//! Quits that macOS starts itself: the Dock's Quit, log out, restart and shut
//! down. They reach the app only as `applicationShouldTerminate:`, which tao's
//! delegate does not have, so it is added here. macOS then waits for an answer
//! while the frontend saves, and carries on with a log out once it has it.
//! ⌘Q and the Quit item do not come here (see `menu.rs`).

#[cfg(target_os = "macos")]
pub use macos::{install, window_gone};

#[cfg(not(target_os = "macos"))]
pub fn install(_app: &tauri::AppHandle) {}
#[cfg(not(target_os = "macos"))]
pub fn window_gone(_app: &tauri::AppHandle) {}

/// What macOS is waiting for.
struct Wait {
    /// Counts the questions, so a time limit knows its own.
    asked: u32,
    /// macOS waits for an answer.
    open: bool,
    /// The frontend has the question, so it is given as long as it needs.
    heard: bool,
}

impl Wait {
    const fn new() -> Self {
        Wait { asked: 0, open: false, heard: false }
    }

    fn ask(&mut self) -> u32 {
        self.asked += 1;
        self.open = true;
        self.heard = false;
        self.asked
    }

    /// Whether question `asked` is still open and nobody took it up.
    fn unheard(&self, asked: u32) -> bool {
        self.open && !self.heard && self.asked == asked
    }

    /// Closes the question. False when none was open: macOS takes one answer.
    fn answer(&mut self) -> bool {
        std::mem::take(&mut self.open)
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::sync::{Mutex, OnceLock};
    use std::time::Duration;

    use objc2::runtime::{AnyClass, AnyObject, Imp, NSObjectProtocol, Sel};
    use objc2::{ffi, sel, MainThreadMarker};
    use objc2_app_kit::{NSApplication, NSApplicationTerminateReply as Reply};
    use tauri::{AppHandle, Emitter, Listener, Manager, UserAttentionType};

    use super::Wait;
    use crate::menu;

    /// The frontend's side: "heard" at once, "ask" when it has a question for
    /// the user, and "go" or "stay" at the end.
    const STATE_EVENT: &str = "terminate-state";
    /// How long the frontend may take to say "heard". A web view that hangs
    /// must not keep the app, or a log out, from ending.
    const LIMIT: Duration = Duration::from_secs(5);

    /// For `should_terminate`, which AppKit calls with nothing of ours.
    static APP: OnceLock<AppHandle> = OnceLock::new();
    static WAIT: Mutex<Wait> = Mutex::new(Wait::new());

    /// Call on the main thread, once tao has set its delegate (`setup` is both).
    pub fn install(app: &AppHandle) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        let Some(delegate) = NSApplication::sharedApplication(mtm).delegate() else { return };
        let selector = sel!(applicationShouldTerminate:);
        // A later tao may have its own: leave that one alone.
        if delegate.respondsToSelector(selector) || APP.set(app.clone()).is_err() {
            return;
        }
        let object: &AnyObject = (*delegate).as_ref();
        let class: *const AnyClass = object.class();
        // SAFETY: the class is registered and lives as long as the app, and the
        // runtime allows adding a method to it at any time. The function has the
        // signature AppKit calls this selector with, and "Q@:@" says the same:
        // it returns an NSUInteger, and takes self, the selector and the sender.
        unsafe {
            let imp = std::mem::transmute::<
                extern "C-unwind" fn(&AnyObject, Sel, &AnyObject) -> Reply,
                Imp,
            >(should_terminate);
            ffi::class_addMethod(class.cast_mut(), selector, imp, c"Q@:@".as_ptr());
        }
        let handle = app.clone();
        app.listen_any(STATE_EVENT, move |event| {
            match serde_json::from_str::<String>(event.payload()).as_deref() {
                Ok("heard") => WAIT.lock().unwrap().heard = true,
                Ok("ask") => come_forward(&handle),
                Ok("go") => answer(&handle, true),
                Ok("stay") => answer(&handle, false),
                _ => {}
            }
        });
    }

    /// AppKit asks once per quit: while it waits, it drops further requests.
    /// It keeps the main run loop going, so the web view, commands, typing and
    /// clicks all work until the answer.
    extern "C-unwind" fn should_terminate(_: &AnyObject, _: Sel, _: &AnyObject) -> Reply {
        // Nothing can be typed before the frontend hears us (see `menu.rs`).
        let Some(app) = APP.get().filter(|app| menu::heard(app)) else {
            return Reply::TerminateNow;
        };
        let asked = WAIT.lock().unwrap().ask();
        // Always asked: only the frontend knows what was typed a moment ago.
        let _ = app.emit(menu::MENU_EVENT, "terminate");
        std::thread::spawn(move || {
            std::thread::sleep(LIMIT);
            if WAIT.lock().unwrap().unheard(asked) {
                answer(app, true);
            }
        });
        Reply::TerminateLater
    }

    /// The window is gone, and the frontend with it: nobody else will answer.
    pub fn window_gone(app: &AppHandle) {
        answer(app, true);
    }

    fn answer(app: &AppHandle, go: bool) {
        if !WAIT.lock().unwrap().answer() {
            return;
        }
        // Only leaves a note for AppKit's waiting loop, so the app does not end
        // inside this call.
        let _ = app.run_on_main_thread(move || {
            if let Some(mtm) = MainThreadMarker::new() {
                NSApplication::sharedApplication(mtm).replyToApplicationShouldTerminate(go);
            }
        });
    }

    /// Quitting from the Dock does not bring the app forward, and the question
    /// would wait unseen. The Dock icon bounces if macOS keeps it behind.
    fn come_forward(app: &AppHandle) {
        let _ = app.show();
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.request_user_attention(Some(UserAttentionType::Critical));
            let _ = window.set_focus();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_open_question_runs_out_of_time() {
        let mut wait = Wait::new();
        let first = wait.ask();
        assert!(wait.unheard(first));
        wait.heard = true;
        assert!(!wait.unheard(first));
        assert!(wait.answer());

        let second = wait.ask();
        assert!(!wait.unheard(first));
        assert!(wait.unheard(second));
    }

    #[test]
    fn a_question_takes_one_answer() {
        let mut wait = Wait::new();
        assert!(!wait.answer());
        let asked = wait.ask();
        assert!(wait.answer());
        assert!(!wait.answer());
        assert!(!wait.unheard(asked));
    }
}

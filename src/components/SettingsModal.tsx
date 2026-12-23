import { openUrl } from "@tauri-apps/plugin-opener";
import { useRef } from "react";
import { useStore, type SettingsSection as Section } from "../store/useStore";
import { shortcutGroups } from "../lib/shortcuts";
import { AppearanceControls } from "./AppearanceMenu";
import { XIcon } from "./icons";
import { versionLabel } from "../lib/version";
import { useModalFocus } from "../lib/modalFocus";

export const LINKS = [
  { label: "GitHub", url: "https://github.com/amit-kap/monocle" },
  { label: "Releases", url: "https://github.com/amit-kap/monocle/releases" },
];

export async function openExternal(url: string) {
  try {
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

const SECTIONS: { id: Section; label: string }[] = [
  { id: "files", label: "Files" },
  { id: "appearance", label: "Appearance" },
  { id: "shortcuts", label: "Shortcuts" },
  { id: "about", label: "About" },
];

/**
 * Settings, opened from the button beside the root folder or with ⌘,. Its
 * sections: Files (hidden files), Appearance (theme, page tint, page width),
 * Shortcuts and About.
 */
export function SettingsModal() {
  const open = useStore((s) => s.settingsOpen);
  const close = useStore((s) => s.closeSettings);
  const showHidden = useStore((s) => s.showHidden);
  const setShowHidden = useStore((s) => s.setShowHidden);
  const section = useStore((s) => s.settingsSection);
  const setSection = useStore((s) => s.openSettings);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalFocus(open, dialogRef, close);

  if (!open) return null;

  return (
    <div className="modal-backdrop" data-settings-backdrop onMouseDown={close}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        data-settings
        tabIndex={-1}
        onMouseDown={(event) => event.stopPropagation()}
        className="flex h-[420px] max-h-[calc(100%-48px)] w-[720px] max-w-[calc(100%-48px)] overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg)] shadow-[var(--shadow-modal)] outline-none"
      >
        <nav className="flex w-[180px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--bg-sidebar)] px-2 py-5">
          <h2 className="mx-2 mb-3.5 text-[20px] font-semibold text-[var(--text)]">Settings</h2>
          {SECTIONS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              data-settings-section={id}
              aria-current={section === id}
              onClick={() => setSection(id)}
              className={`flex h-[30px] items-center rounded-[6px] px-2 text-left text-[13px] ${
                section === id
                  ? "bg-[var(--bg-active)] font-semibold text-[var(--text)]"
                  : "font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="relative flex min-w-0 flex-1 flex-col gap-5 overflow-y-auto px-7 py-6">
          <button
            type="button"
            aria-label="Close settings"
            title="Close"
            onClick={close}
            className="absolute right-3.5 top-3.5 grid size-7 place-items-center rounded-[6px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)]"
          >
            <XIcon />
          </button>

          {section === "files" && (
            <>
              <div>
                <h3 className="mb-1.5 text-[13px] font-semibold">Places</h3>
                <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                  The folders in the sidebar. Monocle starts with your home folder; add more
                  with Add place… at the foot of the sidebar, or remove one from its menu.
                </p>
              </div>
              <div className="flex items-center gap-4">
                <div className="flex-1">
                  <h3 className="mb-1.5 text-[13px] font-semibold">
                    Show hidden files and folders
                  </h3>
                  <p className="text-[12px] leading-[18px] text-[var(--text-muted)]">
                    Names that start with a dot. Agent folders such as .claude always show.
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={showHidden}
                  aria-label="Show hidden files and folders"
                  data-hidden-toggle
                  onClick={() => void setShowHidden(!showHidden)}
                  className={`relative h-5 w-[34px] shrink-0 rounded-full transition-colors ${
                    showHidden ? "bg-[var(--accent)]" : "bg-[var(--switch-off)]"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 size-4 rounded-full bg-[var(--switch-knob)] transition-[left] ${
                      showHidden ? "left-4" : "left-0.5"
                    }`}
                  />
                </button>
              </div>
            </>
          )}

          {section === "shortcuts" && (
            <div data-shortcuts-section className="flex flex-col gap-5">
              {shortcutGroups.map((group) => (
                <div key={group.label}>
                  <h3 className="mb-1.5 text-[13px] font-semibold">{group.label}</h3>
                  <dl className="text-[12px] text-[var(--text-muted)]">
                    {group.items.map((item) => (
                      <div key={item.label} className="flex h-7 items-center justify-between gap-4">
                        <dt>{item.label}</dt>
                        <dd>
                          <kbd>{item.keys}</kbd>
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
          )}

          {section === "about" && (
            <div data-about-section className="flex flex-col gap-3">
              <p data-app-version className="text-[13px] font-semibold">
                {versionLabel(__APP_VERSION__, __APP_BUILD__)}
              </p>
              <div className="flex flex-col items-start gap-2 text-[12px] leading-[18px] text-[var(--text-muted)]">
                {LINKS.map(({ label, url }) => (
                  <a
                    key={url}
                    href={url}
                    data-about-link
                    onClick={(event) => {
                      event.preventDefault();
                      void openExternal(url);
                    }}
                    className="hover:text-[var(--text)] hover:underline"
                  >
                    {label}
                  </a>
                ))}
              </div>
            </div>
          )}

          {section === "appearance" && (
            <div data-appearance-section className="flex flex-col gap-5">
              <AppearanceControls />
            </div>
          )}

        </div>
      </div>
    </div>
  );
}

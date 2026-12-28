use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::SystemTime;

/// Our own writes remembered at once. Forgetting one is harmless: its event
/// then reaches the UI, which finds the text it already has.
const MAX_SELF_WRITES: usize = 256;

/// The files this app wrote itself, by path, so the watcher can tell an agent's
/// edit from our own save.
#[derive(Default)]
pub(crate) struct SelfWrites(pub(crate) Arc<Mutex<HashMap<String, Stamp>>>);

/// What a file we wrote looks like on disk. Any later write by someone else
/// changes at least one of these, however soon it comes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Stamp {
    identity: Option<Identity>,
    modified: SystemTime,
    len: u64,
}

impl Stamp {
    /// The file at `path` now (a link's target), or none when it is gone.
    fn of(path: &Path) -> Option<Self> {
        let meta = fs::metadata(path).ok()?;
        Some(Stamp {
            identity: meta_identity(&meta),
            modified: meta.modified().ok()?,
            len: meta.len(),
        })
    }
}

/// A folder's device and inode: what tells a Place's root from another folder
/// put at the same path.
pub(crate) type Identity = (u64, u64);

#[cfg(unix)]
fn meta_identity(meta: &fs::Metadata) -> Option<Identity> {
    use std::os::unix::fs::MetadataExt;
    Some((meta.dev(), meta.ino()))
}

#[cfg(not(unix))]
fn meta_identity(_meta: &fs::Metadata) -> Option<Identity> {
    None
}

pub(crate) fn identity(path: &Path) -> Option<Identity> {
    fs::metadata(path).ok().as_ref().and_then(meta_identity)
}

/// Remember that the file now at `file` is our own write to `path`.
pub(crate) fn note_self_write(own: &mut HashMap<String, Stamp>, path: &str, file: &Path) {
    if own.len() >= MAX_SELF_WRITES {
        own.clear();
    }
    match Stamp::of(file) {
        Some(stamp) => own.insert(path.to_string(), stamp),
        None => own.remove(path),
    };
}

pub(crate) fn save_note(
    writes: &SelfWrites,
    path: &str,
    contents: &str,
    expected: Option<&str>,
) -> Result<Option<String>, String> {
    let original = Path::new(path);
    let real = write_target(original);
    replace_file(original, contents, expected, |tmp| {
        // The rename keeps the temporary file's stamp. The lock is held until
        // the rename is done, so the watcher never compares in between.
        let mut own = writes.0.lock().unwrap();
        note_self_write(&mut own, path, tmp);
        if real != original {
            note_self_write(&mut own, &real.to_string_lossy(), tmp);
        }
        own
    })
}

/// The text of `target` when it is not `expected`, read as the UI reads a note:
/// without a byte order mark, and with a mark in place of each invalid byte. A
/// missing file has no text to lose.
fn other_text(target: &Path, expected: &str) -> Result<Option<String>, String> {
    let bytes = match fs::read(target) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
    };
    let raw = String::from_utf8_lossy(&bytes);
    let text = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
    Ok((text != expected && raw != expected).then(|| text.to_string()))
}

/// Where a save really goes: a symlinked note writes through to its target,
/// leaving the link itself in place.
fn write_target(target: &Path) -> std::path::PathBuf {
    if let Ok(meta) = fs::symlink_metadata(target) {
        if meta.file_type().is_symlink() {
            if let Ok(real) = fs::canonicalize(target) {
                return real;
            }
            if let Ok(link) = fs::read_link(target) {
                return if link.is_absolute() {
                    link
                } else {
                    target.parent().unwrap_or(Path::new(".")).join(link)
                };
            }
        }
    }
    target.to_path_buf()
}

#[cfg(target_os = "macos")]
fn copy_xattrs(from: &Path, to: &Path) -> Result<(), String> {
    use std::ffi::{c_char, c_int, c_void, CString};
    use std::os::unix::ffi::OsStrExt;
    extern "C" {
        fn listxattr(path: *const c_char, namebuf: *mut c_char, size: usize, options: c_int) -> isize;
        fn getxattr(
            path: *const c_char,
            name: *const c_char,
            value: *mut c_void,
            size: usize,
            position: u32,
            options: c_int,
        ) -> isize;
        fn setxattr(
            path: *const c_char,
            name: *const c_char,
            value: *const c_void,
            size: usize,
            position: u32,
            options: c_int,
        ) -> c_int;
    }
    let cpath = |p: &Path| CString::new(p.as_os_str().as_bytes()).map_err(|e| e.to_string());
    let from_c = cpath(from)?;
    let to_c = cpath(to)?;
    let needed = unsafe { listxattr(from_c.as_ptr(), std::ptr::null_mut(), 0, 0) };
    if needed <= 0 {
        return Ok(());
    }
    let mut names = vec![0u8; needed as usize];
    let got = unsafe {
        listxattr(
            from_c.as_ptr(),
            names.as_mut_ptr().cast::<c_char>(),
            names.len(),
            0,
        )
    };
    if got <= 0 {
        return Ok(());
    }
    for raw in names[..got as usize].split(|b| *b == 0).filter(|n| !n.is_empty()) {
        let Ok(name) = CString::new(raw) else { continue };
        let size = unsafe {
            getxattr(from_c.as_ptr(), name.as_ptr(), std::ptr::null_mut(), 0, 0, 0)
        };
        if size < 0 {
            continue;
        }
        let mut value = vec![0u8; size as usize];
        let read = unsafe {
            getxattr(
                from_c.as_ptr(),
                name.as_ptr(),
                value.as_mut_ptr().cast::<c_void>(),
                value.len(),
                0,
                0,
            )
        };
        if read < 0 {
            continue;
        }
        let ok = unsafe {
            setxattr(
                to_c.as_ptr(),
                name.as_ptr(),
                value.as_ptr().cast::<c_void>(),
                read as usize,
                0,
                0,
            )
        };
        if ok != 0 {
            return Err(format!("Couldn't copy extended attribute {}", name.to_string_lossy()));
        }
    }
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn copy_xattrs(_from: &Path, _to: &Path) -> Result<(), String> {
    Ok(())
}

/// Write beside the target and rename over it. `before_rename` gets the finished
/// temporary file, so the caller can mark the write as its own before the
/// watcher sees the rename; what it returns is held until the rename is done.
/// The check against `expected` comes last, right before the rename. A
/// symlinked note writes through to its target, keeping the target's
/// permissions and extended attributes (Finder tags), so the link stays a link.
fn replace_file<Held>(
    target: &Path,
    contents: &str,
    expected: Option<&str>,
    before_rename: impl FnOnce(&Path) -> Held,
) -> Result<Option<String>, String> {
    let target = write_target(target);
    let target = target.as_path();
    let name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("invalid path")?;
    let tmp = target.with_file_name(format!(".{name}.tmp-brief"));
    let old = fs::metadata(target).ok();
    fs::write(&tmp, contents).map_err(|e| e.to_string())?;
    if let Some(meta) = &old {
        fs::set_permissions(&tmp, meta.permissions()).map_err(|e| e.to_string())?;
        copy_xattrs(target, &tmp)?;
    }
    let _held = before_rename(&tmp);
    let found = match expected {
        Some(expected) => other_text(target, expected),
        None => Ok(None),
    };
    if !matches!(found, Ok(None)) {
        let _ = fs::remove_file(&tmp);
        return found;
    }
    fs::rename(&tmp, target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    Ok(None)
}

/// Decode standard base64 from the IPC payload without a JSON number array for
/// every byte of a pasted image.
pub(crate) fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    fn value(byte: u8) -> Option<u8> {
        match byte {
            b'A'..=b'Z' => Some(byte - b'A'),
            b'a'..=b'z' => Some(byte - b'a' + 26),
            b'0'..=b'9' => Some(byte - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let mut out = Vec::new();
    let mut buffer: u32 = 0;
    let mut bits = 0;
    for byte in input.bytes() {
        if byte.is_ascii_whitespace() {
            continue;
        }
        if byte == b'=' {
            break;
        }
        let value = value(byte).ok_or("invalid base64 image data")?;
        buffer = (buffer << 6) | value as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    if bits >= 6 {
        return Err("invalid base64 image data".into());
    }
    Ok(out)
}

/// Save `bytes` into an `assets` folder beside the note. Returns the path
/// relative to the note, and the full path.
pub(crate) fn store_asset(note: &Path, bytes: &[u8], ext: &str) -> Result<(String, std::path::PathBuf), String> {
    let ext: String = ext
        .trim_start_matches('.')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    let ext = if ext.is_empty() { "png".to_string() } else { ext };
    let dir = note.parent().ok_or("invalid path")?.join("assets");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut name = format!("image-{stamp}.{ext}");
    let mut n = 2;
    while dir.join(&name).exists() {
        name = format!("image-{stamp}-{n}.{ext}");
        n += 1;
    }
    let full = dir.join(&name);
    fs::write(&full, bytes).map_err(|e| e.to_string())?;
    Ok((format!("assets/{name}"), full))
}

/// We wrote this path and something is still there. We write by renaming over
/// the file, so one that is gone was removed by someone else.
fn is_own_write<T>(own: &HashMap<String, T>, path: &str) -> bool {
    own.contains_key(path) && fs::symlink_metadata(path).is_ok()
}

/// The file at `path` is still the very one we wrote. Once it is not, our write
/// is over and is forgotten.
pub(crate) fn still_ours(own: &mut HashMap<String, Stamp>, path: &str) -> bool {
    let ours = is_own_write(own, path) && own.get(path) == Stamp::of(Path::new(path)).as_ref();
    if !ours {
        own.remove(path);
    }
    ours
}

#[cfg(test)]
mod tests {
    use std::time::Instant;

    use super::*;
    use crate::tests::scratch;

    /// A write that replaces whatever is there.
    fn atomic_write(target: &Path, contents: &str, before: impl FnOnce()) -> Result<(), String> {
        replace_file(target, contents, None, |_| before()).map(|_| ())
    }

    #[test]
    fn decodes_base64_image_bytes() {
        assert_eq!(decode_base64("AQID").unwrap(), vec![1, 2, 3]);
        assert_eq!(decode_base64("AQI=").unwrap(), vec![1, 2]);
        assert!(decode_base64("not!base64").is_err());
    }

    #[test]
    fn atomic_write_replaces_the_file_and_leaves_no_temporary() {
        let dir = scratch("atomic");
        let file = dir.join("a.md");
        fs::write(&file, "old").unwrap();
        let mut marked = false;
        atomic_write(&file, "new text\n", || marked = true).unwrap();
        assert!(marked);
        assert_eq!(fs::read_to_string(&file).unwrap(), "new text\n");
        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        assert_eq!(leftovers, vec!["a.md"]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn writing_through_a_link_keeps_the_link_permissions_and_tags() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = scratch("link-write");
        let target = dir.join("AGENTS.md");
        fs::write(&target, "old\n").unwrap();
        fs::set_permissions(&target, fs::Permissions::from_mode(0o640)).unwrap();
        let tag = std::process::Command::new("/usr/bin/xattr")
            .args(["-w", "com.example.monocle", "keep me"])
            .arg(&target)
            .status()
            .unwrap();
        assert!(tag.success());

        let link = dir.join("CLAUDE.md");
        symlink(&target, &link).unwrap();
        let mut marked = false;
        atomic_write(&link, "new text\n", || marked = true).unwrap();
        assert!(marked);
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
        assert_eq!(fs::read_to_string(&target).unwrap(), "new text\n");
        assert_eq!(fs::metadata(&target).unwrap().permissions().mode() & 0o777, 0o640);
        let xattr = std::process::Command::new("/usr/bin/xattr")
            .args(["-p", "com.example.monocle"])
            .arg(&target)
            .output()
            .unwrap();
        assert_eq!(String::from_utf8_lossy(&xattr.stdout), "keep me\n");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn saves_an_asset_beside_the_note_and_returns_a_relative_path() {
        let dir = scratch("asset");
        let note = dir.join("note.md");
        let (relative, full) = store_asset(&note, &[1, 2, 3], ".PNG!").unwrap();
        assert!(relative.starts_with("assets/image-"));
        assert!(relative.ends_with(".PNG"));
        assert_eq!(fs::read(&full).unwrap(), vec![1, 2, 3]);
        assert_eq!(full.parent().unwrap(), dir.join("assets"));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_note_deleted_right_after_our_save_is_not_our_write() {
        let dir = scratch("own-write");
        let note = dir.join("a.md");
        fs::write(&note, "x").unwrap();
        let path = note.to_string_lossy().to_string();
        let own = HashMap::from([(path.clone(), Instant::now())]);
        assert!(is_own_write(&own, &path));
        assert!(!is_own_write(&own, &dir.join("b.md").to_string_lossy()));
        fs::remove_file(&note).unwrap();
        assert!(!is_own_write(&own, &path));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_the_very_file_we_wrote_is_our_write() {
        let dir = scratch("stamp").canonicalize().unwrap();
        let writes = SelfWrites::default();
        let ours = |path: &Path| still_ours(&mut writes.0.lock().unwrap(), &path.to_string_lossy());
        let note = dir.join("a.md");
        let path = note.to_string_lossy().to_string();

        // Two saves in a row: the last one is on disk, and it is ours.
        save_note(&writes, &path, "one", None).unwrap();
        save_note(&writes, &path, "two", None).unwrap();
        assert!(ours(&note));
        // The same length, written in place.
        fs::write(&note, "TWO").unwrap();
        assert!(!ours(&note));
        assert!(writes.0.lock().unwrap().is_empty(), "a write that is over is forgotten");
        // Replaced by a rename, as many agents write.
        save_note(&writes, &path, "two", None).unwrap();
        fs::write(dir.join("other"), "two").unwrap();
        fs::rename(dir.join("other"), &note).unwrap();
        assert!(!ours(&note));

        // A linked note: the watcher reports the target, but both are ours.
        let link = dir.join("link.md");
        std::os::unix::fs::symlink(&note, &link).unwrap();
        save_note(&writes, &link.to_string_lossy(), "three", None).unwrap();
        assert!(ours(&link) && ours(&note));
        fs::write(&note, "THREE").unwrap();
        assert!(!ours(&link) && !ours(&note));

        // The list of our writes stays short.
        for n in 0..MAX_SELF_WRITES + 5 {
            let path = dir.join(format!("{n}.md"));
            save_note(&writes, &path.to_string_lossy(), "x", None).unwrap();
        }
        assert!(writes.0.lock().unwrap().len() <= MAX_SELF_WRITES);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_save_never_replaces_text_it_did_not_expect() {
        let dir = scratch("expected");
        let writes = SelfWrites::default();
        let note = dir.join("a.md");
        let save = |path: &Path, contents: &str, expected: &str| {
            save_note(&writes, &path.to_string_lossy(), contents, Some(expected)).unwrap()
        };
        fs::write(&note, "old\r\n").unwrap();
        assert_eq!(save(&note, "mine\r\n", "old\r\n"), None);
        assert_eq!(fs::read(&note).unwrap(), b"mine\r\n");

        fs::write(&note, "agent\r\n").unwrap();
        assert_eq!(save(&note, "mine 2", "mine\r\n").as_deref(), Some("agent\r\n"));
        assert_eq!(fs::read(&note).unwrap(), b"agent\r\n");
        // Line endings are part of the text.
        assert_eq!(save(&note, "mine 2", "agent\n").as_deref(), Some("agent\r\n"));
        // An emptied note is an edit too.
        fs::write(&note, "").unwrap();
        assert_eq!(save(&note, "mine 2", "agent\r\n").as_deref(), Some(""));
        // Through a link: the target is what counts.
        let link = dir.join("link.md");
        std::os::unix::fs::symlink(&note, &link).unwrap();
        fs::write(&note, "agent").unwrap();
        assert_eq!(save(&link, "mine", "").as_deref(), Some("agent"));
        assert_eq!(save(&link, "mine", "agent"), None);
        assert_eq!(fs::read(&note).unwrap(), b"mine");
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());

        let mut names: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().to_string())
            .collect();
        names.sort();
        assert_eq!(names, vec!["a.md", "link.md"], "no temporary file is left");
        fs::remove_dir_all(&dir).unwrap();
    }

    /// The UI reads a note without its byte order mark and with U+FFFD for
    /// invalid bytes. Such a note, and one that is missing, can still be saved.
    #[test]
    fn a_note_the_ui_reads_differently_can_still_be_saved() {
        let dir = scratch("expected-bytes");
        let writes = SelfWrites::default();
        let note = dir.join("a.md");
        let path = note.to_string_lossy().to_string();
        let cases: [(&[u8], &str, &str); 4] = [
            (b"\xef\xbb\xbfhi\r\n", "hi\r\n", "hi\r\n"),
            // Saved with the mark still in the text.
            (b"\xef\xbb\xbfhi", "\u{feff}hi", "hi"),
            (b"a\xffb\xe2\x82", "a\u{fffd}b\u{fffd}", "a\u{fffd}b\u{fffd}"),
            (b"\xed\xa0\x80", "\u{fffd}\u{fffd}\u{fffd}", "\u{fffd}\u{fffd}\u{fffd}"),
        ];
        for (bytes, expected, shown) in cases {
            fs::write(&note, bytes).unwrap();
            assert_eq!(save_note(&writes, &path, "new", Some("else")).unwrap().as_deref(), Some(shown));
            assert_eq!(fs::read(&note).unwrap(), bytes);
            assert_eq!(save_note(&writes, &path, "new", Some(expected)).unwrap(), None);
            assert_eq!(fs::read(&note).unwrap(), b"new");
        }
        fs::remove_file(&note).unwrap();
        assert_eq!(save_note(&writes, &path, "back", Some("new")).unwrap(), None);
        assert_eq!(fs::read(&note).unwrap(), b"back");
        fs::remove_dir_all(&dir).unwrap();
    }
}

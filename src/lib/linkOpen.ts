import { openUrl } from "@tauri-apps/plugin-opener";
import { linkContext } from "../editor/extensions/WikiLink";
import { resolveTarget } from "./context";
import { isNote } from "./noteName";
import { isRelativeFile } from "./outline";

// What opening a Markdown link does (T112). Only web and mail addresses leave
// the app; a relative path opens a note Monocle knows, as a wiki link would.

const decode = (text: string) => {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
};

export function openHref(href: string, newTab: boolean): void {
  if (/^(https?:|mailto:)/i.test(href)) {
    void openUrl(href).catch(() => {});
    return;
  }
  const { notes, path, open } = linkContext();
  if (!path || !open || !href) return;
  const hash = href.indexOf("#");
  const heading = hash < 0 ? "" : decode(href.slice(hash + 1));
  if (hash === 0) {
    if (heading) open(path, heading, newTab, true);
    return;
  }
  // Any other scheme, `javascript:` among them, is not a file.
  if (!isRelativeFile(href)) return;
  const target = resolveTarget(path, href).normalize("NFC");
  if (!isNote(target)) return;
  const same = (other: string) => other.normalize("NFC") === target;
  const found = same(path) ? path : notes.find((note) => same(note.path))?.path;
  if (found) open(found, heading, newTab, true);
}

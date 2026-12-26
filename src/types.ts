export type TreeNode = {
  name: string;
  path: string;
  kind: "file" | "dir";
  children?: TreeNode[];
  /** Files: size on disk in bytes, for the token estimate. */
  size?: number;
  /** Files: a link to a note. The watcher reports the target's path, so these are checked when the window returns. */
  link?: boolean;
  /** Folders: whether a note sits inside, at any depth. Folders without are dimmed. */
  hasNotes?: boolean;
  /** Folders: the top of a git repository. */
  repo?: boolean;
  /** Top-level rows only: a Place, one of the folders the sidebar is built from. */
  place?: boolean;
  /** Places: the parent folder, shown when two Places share a name. */
  hint?: string;
  /** Places: the folder can't be read (moved, deleted, or a drive that's gone). */
  missing?: boolean;
  /**
   * Set on a row that stands for several folders folded into one
   * (`Research / _feeds / 2026`), or for a folder folded into its only
   * `SKILL.md`. The names, outermost first.
   */
  label?: string[];
  /**
   * Folded folder rows: the innermost folder, which is the one the folder
   * page opens (`path` stays the outermost, which the chevron expands).
   */
  openPath?: string;
};

export type ChangeNotice = {
  /** The text before the outside edit, or null when we never saw it. */
  before: string | null;
  after: string;
  at: number;
  /** The file was deleted or moved away outside the app. */
  gone?: boolean;
  /**
   * The edit met unsaved edits: the editor does not show `after`, and nothing
   * is saved over it until the user picks a version.
   */
  clash?: boolean;
  /**
   * The editor never took this edit, because typing began while it was read.
   * Holds the `loadId` of that buffer: once the note is loaded again it no
   * longer matches.
   */
  putOff?: number;
};

/** What git knows about the open note, when it lives in a repository. */
export type GitNote = {
  /** The note this was read for. */
  path: string;
  /** The repository's top folder. */
  root: string;
  /** The note's text in the last commit, or null when it was never committed. */
  head: string | null;
  /** The current branch, or null on a detached HEAD. */
  branch: string | null;
  /** Whether the repository has a remote to push to. */
  remote: boolean;
  /** Commits on this branch that the remote does not have yet. */
  ahead: number;
  /** Commits on the remote this branch does not have yet, as of the last fetch. */
  behind: number;
  /** The first remote's host (`github.com`), to name it in messages. */
  host: string | null;
};

export type ViewMode = "rich" | "source" | "split";

export type NoteFile = {
  name: string;
  path: string;
};

/** The right panel's sections, in the order they are stacked. */
export const RIGHT_SECTIONS = ["outline", "changes", "context"] as const;
export type RightSection = (typeof RIGHT_SECTIONS)[number];

export type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";

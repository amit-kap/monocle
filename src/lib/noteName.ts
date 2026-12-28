// What counts as a note's file name: it ends in `.md` or `.markdown`, any case.

/** The extension as a regex source, for patterns that hold more around it. */
export const NOTE_EXT_SOURCE = "\\.(?:md|markdown)";

const NOTE_EXT = new RegExp(`${NOTE_EXT_SOURCE}$`, "i");

export const isNote = (path: string) => NOTE_EXT.test(path);

export const stripNoteExt = (name: string) => name.replace(NOTE_EXT, "");

/** The extension as written (`.MD` stays `.MD`), or undefined for a non-note. */
export const noteExt = (name: string) => NOTE_EXT.exec(name)?.[0];

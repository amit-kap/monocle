import { useEffect, useRef, useState } from "react";
import { baseName as fileName } from "../../lib/treeView";
import { stripNoteExt } from "../../lib/noteName";
import { useStore } from "../../store/useStore";

/** The title above the note: its draft, its height, and the rename it commits. */
export function useTitleField(activePath: string | null) {
  const renameNote = useStore((s) => s.renameNote);
  const titleRef = useRef<HTMLTextAreaElement>(null);

  // From the path, not the tree: a note outside every Place has a name too.
  const baseName = activePath ? stripNoteExt(fileName(activePath)) : "";
  const [title, setTitle] = useState(baseName);
  const setTitleDraft = useStore((s) => s.setTitleDraft);
  const renameFails = useStore((s) => s.renameFails);

  // The tree row and the breadcrumb follow the title as it is typed.
  useEffect(() => {
    if (!activePath) return;
    const next = title.trim();
    setTitleDraft(next && next !== baseName ? { path: activePath, name: next } : null);
  }, [title, baseName, activePath, setTitleDraft]);

  useEffect(() => {
    setTitle(baseName);
  }, [activePath, baseName, renameFails]);

  useEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [title, baseName, activePath]);

  async function commitTitle() {
    if (!activePath) return;
    const next = title.trim();
    if (!next || next === baseName) {
      setTitle(baseName);
      return;
    }
    const path = activePath;
    const renamed = await renameNote(path, next);
    // A failed rename leaves the file's old name, so the title goes back to it.
    if (!renamed && useStore.getState().activePath === path) setTitle(baseName);
  }

  return { baseName, title, setTitle, titleRef, commitTitle };
}

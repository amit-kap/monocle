import { useRef } from "react";
import type { Editor } from "@tiptap/react";
import { useStore } from "../../store/useStore";

// How long the editor waits after the last keystroke before saving: about a
// second, so a burst of typing is one write.
const AUTOSAVE_DELAY = 1000;

export function useAutosave(getEditor: () => Editor | null, composeText: () => string) {
  // Autosave about a second after the last edit, and when focus leaves the
  // editor. ⌘S still saves on demand.
  const saveTimer = useRef<number | null>(null);

  function cancelAutosave() {
    if (saveTimer.current === null) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
  }

  function flushSave() {
    const editor = getEditor();
    cancelAutosave();
    const state = useStore.getState();
    if (!editor || !state.activePath || state.status !== "dirty") return;
    void state.save(composeText());
  }

  function scheduleAutosave() {
    const editor = getEditor();
    cancelAutosave();
    // Keyed on loadId, not the path: a rename keeps the buffer, so a pending
    // save must follow it to the new name instead of being dropped.
    const { activePath, loadId } = useStore.getState();
    if (!activePath) return;
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      const state = useStore.getState();
      // The note may have been closed or replaced while we waited.
      if (!editor || !state.activePath || state.loadId !== loadId) return;
      void state.save(composeText());
    }, AUTOSAVE_DELAY);
  }

  return { cancelAutosave, flushSave, scheduleAutosave };
}

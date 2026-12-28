import { useEffect } from "react";
import type { Editor } from "@tiptap/react";
import { saveAsset } from "../../lib/fs";
import { altFromName, imageExtension } from "../../lib/imagePaste";
import { setImagePicker } from "../../editor/slashItems";
import { useStore } from "../../store/useStore";

/** Saving a picked, pasted or dropped image beside the note and inserting it. */
export function useImageInsert(getEditor: () => Editor | null) {
  async function insertImage(file: File, options: { at?: number } = {}) {
    const editor = getEditor();
    // Keyed on loadId, not the path: the image belongs to the note it was
    // dropped or pasted into, and follows it through a rename.
    const { activePath, loadId } = useStore.getState();
    if (!editor || !activePath) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      // The path as it is now: saving beside an old one would make a renamed
      // folder again.
      const note = useStore.getState();
      if (!note.activePath || note.loadId !== loadId) return;
      const src = await saveAsset(note.activePath, bytes, imageExtension(file));
      if (useStore.getState().loadId !== loadId) return;
      const attrs = { src, alt: altFromName(file.name) };
      if (options.at !== undefined) {
        const pos = Math.max(0, Math.min(options.at, editor.state.doc.content.size));
        editor.chain().focus().insertContentAt(pos, { type: "image", attrs }).run();
      } else {
        editor.chain().focus().setImage(attrs).run();
      }
    } catch (error) {
      useStore.getState().setError(`Couldn't save the image: ${String(error)}`);
    }
  }

  // The slash menu's Image item opens a file picker; the file is saved beside
  // the note like a pasted one.
  useEffect(() => {
    setImagePicker(() => {
      const input = document.createElement("input");
      input.type = "file";
      input.accept = "image/*";
      input.onchange = () => {
        const file = input.files?.[0];
        if (file) void insertImage(file);
      };
      input.click();
    });
    return () => setImagePicker(null);
  });

  return insertImage;
}

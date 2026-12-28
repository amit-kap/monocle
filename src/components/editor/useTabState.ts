import { useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import type { Editor } from "@tiptap/react";
import type { EditorState } from "@tiptap/pm/state";
import { useStore } from "../../store/useStore";
import { toMarkdown } from "../../lib/markdown";
import { splitFrontmatter } from "../../lib/frontmatter";
import { loadDocument, restoreSelection } from "../../editor/loadDocument";
import { setFoldPath } from "../../editor/extensions/Folding";
import type { SourceHandle } from "../SourcePane";
import type { Doc } from "./useNoteText";

type TabState = {
  editor: Editor | null;
  editorDom: HTMLDivElement | null;
  loadId: number;
  doc: MutableRefObject<Doc>;
  sourceRef: RefObject<SourceHandle | null>;
  composeText: () => string;
  cancelAutosave: () => void;
  setFrontmatter: (frontmatter: string) => void;
};

/** Loads the open note on each new loadId, and keeps what each tab had. */
export function useTabState({
  editor,
  editorDom,
  loadId,
  doc,
  sourceRef,
  composeText,
  cancelAutosave,
  setFrontmatter,
}: TabState) {
  // Each tab keeps its note's editor state and scroll while another tab is
  // selected. Only the selected tab's note is ever loaded in the editor.
  const tabStates = useRef(
    new Map<number, { path: string; text: string; state: EditorState; scroll: number }>(),
  );
  const shown = useRef<{ tab: number; path: string | null }>({ tab: 0, path: null });
  const lastScroll = useRef(0);

  useEffect(() => {
    // Keyed on loadId, not activePath: renaming the open note must not
    // replace the buffer with the content loaded when it was opened.
    const { activePath, activeContent, activeTab, tabs } = useStore.getState();
    if (!editor) return;
    // Leaving a tab: keep its note's selection, undo history and scroll.
    // Its edits were saved before the switch, so the text is what is on disk.
    const leaving = shown.current;
    if (leaving.path && leaving.tab !== activeTab) {
      tabStates.current.set(leaving.tab, {
        path: leaving.path,
        text: composeText(),
        state: editor.state,
        scroll: lastScroll.current,
      });
    }
    for (const id of tabStates.current.keys()) {
      if (!tabs.some((t) => t.id === id)) tabStates.current.delete(id);
    }
    // Reloading the open note from an outside edit keeps the same tab and path.
    const sameNoteReload =
      leaving.path !== null && leaving.path === activePath && leaving.tab === activeTab;
    const previousSelection = sameNoteReload ? editor.state.selection : null;
    const previousScroller = editorDom?.closest(".editor-scroll") as HTMLElement | null;
    const previousScroll = sameNoteReload
      ? (previousScroller?.scrollTop ?? lastScroll.current)
      : 0;
    shown.current = { tab: activeTab, path: activePath };
    if (!activePath) return;
    cancelAutosave();
    const split = splitFrontmatter(activeContent);
    // Back in a tab: its kept state comes back, unless the file changed since.
    const kept = tabStates.current.get(activeTab);
    tabStates.current.delete(activeTab);
    const restore = kept && kept.path === activePath && kept.text === activeContent ? kept : null;
    // Detach the previous note's folds while its content is swapped out, so
    // nothing is saved against the wrong note; then attach this note's.
    setFoldPath(editor.view, null);
    if (restore) editor.view.updateState(restore.state);
    else {
      loadDocument(editor, split.body);
      if (sameNoteReload && previousSelection) {
        restoreSelection(editor, { from: previousSelection.from, to: previousSelection.to });
      }
    }
    setFoldPath(editor.view, activePath);
    const scrollTo = restore?.scroll ?? (sameNoteReload ? previousScroll : 0);
    lastScroll.current = scrollTo;
    doc.current = {
      original: activeContent,
      frontmatter: split.frontmatter,
      body: split.body,
      baseline: toMarkdown(editor),
      sourceText: null,
    };
    setFrontmatter(split.frontmatter);
    sourceRef.current?.setText(activeContent);
    // Deliberately no focus() here: keeping the caret out of the note means
    // arrow keys keep working in whatever the user had focused — the sidebar
    // tree, say. Opens that do want the caret (⌘N, ⌘P, a file from outside)
    // ask for it through the store.
    const scroller = editorDom?.closest(".editor-scroll") as HTMLElement | null;
    if (!scroller) return;
    scroller.scrollTop = scrollTo;
    const raf = requestAnimationFrame(() => {
      scroller.scrollTop = scrollTo;
    });
    return () => cancelAnimationFrame(raf);
  }, [editor, loadId, editorDom]);

  return { lastScroll };
}

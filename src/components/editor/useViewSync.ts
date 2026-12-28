import { useEffect, useRef, type MutableRefObject, type RefObject } from "react";
import type { Editor } from "@tiptap/react";
import { useStore } from "../../store/useStore";
import { toMarkdown } from "../../lib/markdown";
import { splitFrontmatter } from "../../lib/frontmatter";
import { loadDocument } from "../../editor/loadDocument";
import type { SourceHandle } from "../SourcePane";
import type { Doc } from "./useNoteText";

// How long the two views wait before catching up with each other.
const SYNC_DELAY = 250;

type ViewSync = {
  getEditor: () => Editor | null;
  doc: MutableRefObject<Doc>;
  sourceRef: RefObject<SourceHandle | null>;
  composeText: () => string;
  setFrontmatter: (frontmatter: string) => void;
  markDirty: () => void;
  cancelAutosave: () => void;
  scheduleAutosave: () => void;
};

/**
 * Keeps the rich and source views, and the live text, caught up with each
 * other. Its unmount cleanup cancels the autosave timer along with its own.
 */
export function useViewSync({
  getEditor,
  doc,
  sourceRef,
  composeText,
  setFrontmatter,
  markDirty,
  cancelAutosave,
  scheduleAutosave,
}: ViewSync) {
  const setLiveText = useStore((s) => s.setLiveText);
  // Rich -> source and source -> rich keep separate timers: a rich edit must
  // not cancel a pending source edit's catch-up (and overwrite it with stale
  // rich text), or the other way round.
  const sourceSyncTimer = useRef<number | null>(null);
  const richSyncTimer = useRef<number | null>(null);
  const pendingSourceText = useRef<string | null>(null);
  const liveTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      cancelAutosave();
      if (sourceSyncTimer.current !== null) window.clearTimeout(sourceSyncTimer.current);
      if (richSyncTimer.current !== null) window.clearTimeout(richSyncTimer.current);
      if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
    },
    [],
  );

  function refreshLiveText() {
    if (liveTimer.current !== null) window.clearTimeout(liveTimer.current);
    liveTimer.current = window.setTimeout(() => {
      liveTimer.current = null;
      setLiveText(composeText());
    }, 200);
  }

  /** The rich view changed: the source view catches up. */
  function syncSourceFromRich() {
    if (sourceSyncTimer.current !== null) window.clearTimeout(sourceSyncTimer.current);
    sourceSyncTimer.current = window.setTimeout(() => {
      sourceSyncTimer.current = null;
      sourceRef.current?.setText(composeText());
    }, SYNC_DELAY);
  }

  /** Apply a pending source edit to the rich view now, before a rich edit. */
  function flushRichFromSource() {
    if (richSyncTimer.current === null) return;
    window.clearTimeout(richSyncTimer.current);
    richSyncTimer.current = null;
    const pending = pendingSourceText.current;
    pendingSourceText.current = null;
    if (pending !== null) syncRichFromSource(pending);
  }

  /** The source view changed: the rich view catches up, and takes over from it. */
  function syncRichFromSource(text: string) {
    const editor = getEditor();
    if (!editor) return;
    const split = splitFrontmatter(text);
    setFrontmatter(split.frontmatter);
    loadDocument(editor, split.body, { keepHistory: true });
    doc.current = {
      original: text,
      frontmatter: split.frontmatter,
      body: split.body,
      baseline: toMarkdown(editor),
      sourceText: doc.current.sourceText,
    };
  }

  function onSourceChange(text: string) {
    doc.current.sourceText = text;
    markDirty();
    scheduleAutosave();
    setLiveText(text);
    pendingSourceText.current = text;
    if (richSyncTimer.current !== null) window.clearTimeout(richSyncTimer.current);
    richSyncTimer.current = window.setTimeout(() => {
      richSyncTimer.current = null;
      const pending = pendingSourceText.current;
      pendingSourceText.current = null;
      if (pending !== null) syncRichFromSource(pending);
    }, SYNC_DELAY);
  }

  function onPropertiesChange(next: string) {
    // A source edit still waiting for its catch-up is part of the body the
    // new frontmatter is composed with.
    flushRichFromSource();
    const d = doc.current;
    d.frontmatter = next;
    setFrontmatter(next);
    d.sourceText = null;
    markDirty();
    scheduleAutosave();
    refreshLiveText();
    syncSourceFromRich();
  }

  return {
    refreshLiveText,
    syncSourceFromRich,
    flushRichFromSource,
    onSourceChange,
    onPropertiesChange,
  };
}

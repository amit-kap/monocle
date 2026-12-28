import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import type { Node as PMNode } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { baseName as fileName } from "../lib/treeView";
import { useStore } from "../store/useStore";
import { modalOpen } from "../lib/modalFocus";
import { toMarkdown } from "../lib/markdown";
import { saveAsset } from "../lib/fs";
import { stripNoteExt } from "../lib/noteName";
import {
  CONTENT,
  columnEdgeLeft,
  widthFromDrag,
  type ColumnSide,
} from "../lib/layout";
import { appExtensions } from "../editor/extensions";
import { setImageBaseDir } from "../editor/extensions/LocalImages";
import {
  setAutosaveStopper,
  setBufferSerializer,
  setCursorHeadingProvider,
  setHistoryRunner,
} from "../lib/editorBuffer";
import { noteDir } from "../lib/imagePath";
import { loadDocument, restoreSelection } from "../editor/loadDocument";
import { splitFrontmatter } from "../lib/frontmatter";
import { composeNote } from "../lib/compose";
import { headingAtLine, parseHeadings } from "../lib/outline";
import { altFromName, imageExtension, isImageFile } from "../lib/imagePaste";
import { setImagePicker } from "../editor/slashItems";
import { BlockHandles } from "./BlockHandles";
import { CodeBlockLanguage } from "./CodeBlockLanguage";
import { setMenuEditor } from "../lib/appMenu";
import { AddFolderLine } from "./PathLine";
import { revealHeading, setFoldPath } from "../editor/extensions/Folding";
import { setWikiContext } from "../editor/extensions/WikiLink";
import { followWikiLink } from "../lib/wikiOpen";
import { LinkPopover } from "./LinkPopover";
import { PropertiesBlock } from "./PropertiesBlock";
import { ResizeHandle } from "./ResizeHandle";
import { SelectionToolbar } from "./SelectionToolbar";
import { TableControls } from "./TableControls";
import { SourcePane, type SourceHandle } from "./SourcePane";

// How long the editor waits after the last keystroke before saving: about a
// second, so a burst of typing is one write.
const AUTOSAVE_DELAY = 1000;
// How long the two views wait before catching up with each other.
const SYNC_DELAY = 250;

/**
 * What the open note is, as the editor sees it. The file's own text is the
 * source of truth: edits are applied to it as small patches rather than by
 * writing the editor's own serialisation, so lines the author never touched
 * stay byte-for-byte as they were.
 */
type Doc = {
  /** The file's text when it was loaded (or when the source view last took over). */
  original: string;
  /** Frontmatter and body of `original`. */
  frontmatter: string;
  body: string;
  /** What the rich editor serialises the body to, untouched. */
  baseline: string;
  /** Set while the source view holds edits the rich view has not caught up with. */
  sourceText: string | null;
};

/**
 * The quiet-chrome :hover rule alone never showed the editor's thumb in the
 * app's WebKit view. Classes set from events do: the thumb shows on hover,
 * while scrolling, and for a second after.
 */
const scrollTimers = new WeakMap<HTMLElement, number>();
function showScrollbar(el: HTMLElement) {
  el.classList.add("is-scrolling");
  window.clearTimeout(scrollTimers.get(el));
  scrollTimers.set(
    el,
    window.setTimeout(() => el.classList.remove("is-scrolling"), 1000),
  );
}

export function EditorPane() {
  const activePath = useStore((s) => s.activePath);
  const activeContent = useStore((s) => s.activeContent);
  const loadId = useStore((s) => s.loadId);
  const markDirty = useStore((s) => s.markDirty);
  const save = useStore((s) => s.save);
  const renameNote = useStore((s) => s.renameNote);
  const setLiveText = useStore((s) => s.setLiveText);
  const view = useStore((s) => s.view);
  const notes = useStore((s) => s.notes);
  const headingRequest = useStore((s) => s.headingRequest);

  const [editorDom, setEditorDom] = useState<HTMLDivElement | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const sourceRef = useRef<SourceHandle>(null);
  // The width lives in the store: the column's drag handles and the settings
  // slider are two controls over the same value.
  const contentWidth = useStore((s) => s.contentWidth);
  const setContentWidth = useStore((s) => s.setContentWidth);
  const tint = useStore((s) => s.tint);
  const [frontmatter, setFrontmatter] = useState("");
  const doc = useRef<Doc>({
    original: "",
    frontmatter: "",
    body: "",
    baseline: "",
    sourceText: null,
  });
  const lastFocus = useRef<"rich" | "source">("rich");
  // Each tab keeps its note's editor state and scroll while another tab is
  // selected. Only the selected tab's note is ever loaded in the editor.
  const tabStates = useRef(
    new Map<number, { path: string; text: string; state: EditorState; scroll: number }>(),
  );
  const shown = useRef<{ tab: number; path: string | null }>({ tab: 0, path: null });
  const lastScroll = useRef(0);

  function startColumnResize(side: ColumnSide, event: ReactMouseEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = contentWidth;

    function onMove(moveEvent: MouseEvent) {
      const next = widthFromDrag(startWidth, moveEvent.clientX - startX, side);
      setContentWidth(next);
    }
    function onUp() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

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

  /** The note's text as it should be on disk right now. */
  const composed = useRef<{
    body: PMNode;
    baseline: string;
    original: string;
    frontmatter: string;
    text: string;
  } | null>(null);

  function composeText(): string {
    const d = doc.current;
    if (d.sourceText !== null) return d.sourceText;
    if (!editor) return d.original;
    // The outline, the source view and the save each ask for the same text.
    const last = composed.current;
    const body = editor.state.doc;
    if (last?.body === body && last.baseline === d.baseline && last.original === d.body && last.frontmatter === d.frontmatter) {
      return last.text;
    }
    const text = composeNote(d, toMarkdown(editor));
    composed.current = { body, baseline: d.baseline, original: d.body, frontmatter: d.frontmatter, text };
    return text;
  }

  // Autosave about a second after the last edit, and when focus leaves the
  // editor. ⌘S still saves on demand.
  const saveTimer = useRef<number | null>(null);
  // Rich -> source and source -> rich keep separate timers: a rich edit must
  // not cancel a pending source edit's catch-up (and overwrite it with stale
  // rich text), or the other way round.
  const sourceSyncTimer = useRef<number | null>(null);
  const richSyncTimer = useRef<number | null>(null);
  const pendingSourceText = useRef<string | null>(null);
  const liveTimer = useRef<number | null>(null);

  function cancelAutosave() {
    if (saveTimer.current === null) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
  }

  function flushSave() {
    cancelAutosave();
    const state = useStore.getState();
    if (!editor || !state.activePath || state.status !== "dirty") return;
    void state.save(composeText());
  }

  function scheduleAutosave() {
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

  async function insertImage(file: File, options: { at?: number } = {}) {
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

  const editor = useEditor({
    extensions: appExtensions,
    content: "",
    editorProps: {
      attributes: { class: "tiptap", spellcheck: "true" },
      handlePaste: (_view, event) => {
        const file = Array.from(event.clipboardData?.files ?? []).find(isImageFile);
        if (!file) return false;
        // A clipboard carrying words as well as an image pastes the words; the
        // image is only taken when there is no text to keep.
        if (event.clipboardData?.getData("text/plain")?.trim()) return false;
        event.preventDefault();
        void insertImage(file);
        return true;
      },
      handleDrop: (view, event) => {
        const file = Array.from(event.dataTransfer?.files ?? []).find(isImageFile);
        if (!file) return false;
        event.preventDefault();
        const pos = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos;
        void insertImage(file, pos === undefined ? {} : { at: pos });
        return true;
      },
    },
    onUpdate: () => {
      // The rich view is in charge again.
      doc.current.sourceText = null;
      markDirty();
      scheduleAutosave();
      refreshLiveText();
      syncSourceFromRich();
    },
    onBlur: () => flushSave(),
  });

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

  const editorFocusRequest = useStore((s) => s.editorFocusRequest);

  useEffect(() => {
    if (!editorFocusRequest) return;
    // ProseMirror focuses with preventScroll, so this doesn't jump the view.
    if (useStore.getState().view === "source") sourceRef.current?.focus();
    else editor?.commands.focus("start", { scrollIntoView: false });
  }, [editor, editorFocusRequest]);

  useEffect(() => {
    // Relative image paths in a note are relative to the note's own folder.
    setImageBaseDir(noteDir(activePath));
  }, [activePath]);

  // `[[links]]` resolve against the notes there are, from the open note.
  useEffect(() => {
    setWikiContext({
      notes,
      path: activePath,
      open: (path, heading, newTab, anchor) =>
        void followWikiLink(path, heading, newTab, anchor),
    });
  }, [notes, activePath]);

  // The menu bar's Edit and Format items act on this editor.
  useEffect(() => (editor ? setMenuEditor(editor) : undefined), [editor]);

  useEffect(() => {
    // Let the unsaved-changes prompt save this buffer on the user's behalf.
    if (!editor) return;
    setBufferSerializer(() => composeText());
    setAutosaveStopper(cancelAutosave);
    setHistoryRunner((action) => {
      const mode = useStore.getState().view;
      const useSource =
        mode === "source" || (mode === "split" && lastFocus.current === "source");
      if (useSource) {
        return action === "undo"
          ? Boolean(sourceRef.current?.undo())
          : Boolean(sourceRef.current?.redo());
      }
      if (!editor) return false;
      return action === "undo" ? editor.commands.undo() : editor.commands.redo();
    });
    setCursorHeadingProvider(() => {
      const mode = useStore.getState().view;
      const useSource =
        mode === "source" || (mode === "split" && lastFocus.current === "source");
      if (useSource) {
        const line = sourceRef.current?.cursorLine() ?? 0;
        const text = sourceRef.current?.getText() ?? composeText();
        return headingAtLine(parseHeadings(text), line)?.index ?? -1;
      }
      let count = 0;
      const head = editor.state.selection.head;
      editor.state.doc.descendants((node, pos) => {
        if (pos >= head) return false;
        if (node.type.name === "heading") count += 1;
        return true;
      });
      return count - 1;
    });
    return () => {
      setBufferSerializer(null);
      setAutosaveStopper(null);
      setCursorHeadingProvider(null);
      setHistoryRunner(null);
    };
    // composeText reads refs and the editor; it needs no other dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.metaKey &&
        !event.ctrlKey &&
        !event.repeat &&
        event.key.toLowerCase() === "s" &&
        !modalOpen()
      ) {
        event.preventDefault();
        if (editor && activePath) void save(composeText());
      }
    }
    window.addEventListener("keydown", onKeyDown);
    // Leaving the window counts as leaving the editor.
    window.addEventListener("blur", flushSave);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", flushSave);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, activePath, save]);

  // Switching to a source view shows the text as it is now.
  useEffect(() => {
    if (view !== "rich") sourceRef.current?.setText(composeText());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);

  // A click in the outline scrolls to the heading, in whichever view shows it.
  useEffect(() => {
    if (!headingRequest.n) return;
    const mode = useStore.getState().view;
    if (mode !== "rich" && sourceRef.current) {
      sourceRef.current.scrollToLine(headingRequest.line);
      return;
    }
    // A heading inside a folded section opens that section first.
    if (editor) revealHeading(editor.view, headingRequest.index);
    const heading = editorDom?.querySelectorAll("h1, h2, h3, h4, h5, h6")[headingRequest.index];
    heading?.scrollIntoView({ block: "start", behavior: "smooth" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [headingRequest, editorDom]);

  // A rename keeps the buffer; point the folds at the note's new path.
  useEffect(() => {
    if (editor) setFoldPath(editor.view, activePath);
  }, [editor, activePath]);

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

  const showRich = view !== "source";
  const showSource = view !== "rich";
  const split = view === "split";

  return (
    <main
      id="note-panel"
      data-tint={tint}
      data-view={view}
      className="page relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]"
    >
      {activePath ? (
        <>
          {/* The page itself: the writing column's tint, full bleed — it runs
              from the titlebar to the bottom edge and rounds nothing. The
              handles' hairlines are the only edges it shows. */}
          {view === "rich" && (
            <>
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 bg-[var(--page)]"
                style={{
                  left: columnEdgeLeft(contentWidth, "left"),
                  width: contentWidth,
                }}
              />
              {(["left", "right"] as const).map((side) => (
                <ResizeHandle
                  key={side}
                  style={{ left: columnEdgeLeft(contentWidth, side) }}
                  onResizeStart={(event) => startColumnResize(side, event)}
                  onReset={() => setContentWidth(CONTENT.default)}
                />
              ))}
            </>
          )}
          <div className="relative flex min-h-0 flex-1">
            {/* Kept mounted while rich view hides it, so the source pane keeps
                its caret, scroll and undo history across view switches. */}
            <div
              className={`relative flex min-h-0 min-w-0 flex-1 ${
                split ? "border-r border-[var(--border)]" : ""
              }`}
              style={{ display: showSource ? undefined : "none" }}
            >
              <SourcePane
                ref={sourceRef}
                visible={showSource}
                initial={activeContent}
                noteKey={activePath}
                onChange={onSourceChange}
                onFocusChange={(focused) => {
                  if (focused) lastFocus.current = "source";
                  else flushSave();
                }}
              />
            </div>
            <div
              className="editor-scroll relative min-w-0 flex-1 overflow-y-auto"
              style={{ display: showRich ? undefined : "none" }}
              onScroll={(event) => {
                const el = event.currentTarget;
                // A hidden pane (a folder page is showing) reads as unscrolled.
                if (el.offsetParent !== null) lastScroll.current = el.scrollTop;
                showScrollbar(el);
              }}
              onPointerEnter={(event) =>
                event.currentTarget.classList.add("is-hovered")
              }
              onPointerLeave={(event) =>
                event.currentTarget.classList.remove("is-hovered")
              }
              onFocusCapture={() => {
                lastFocus.current = "rich";
                flushRichFromSource();
              }}
            >
              <div
                /* 40px top and bottom, 64px each side: the frame's column. */
                className="mx-auto w-full px-16 py-10"
                style={{ maxWidth: split ? undefined : contentWidth }}
              >
                {activePath && <AddFolderLine path={activePath} />}
                <textarea
                  ref={titleRef}
                  value={title}
                  rows={1}
                  onChange={(event) => setTitle(event.currentTarget.value)}
                  onBlur={() => void commitTitle()}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      // Hand the caret back to the body, where it was last —
                      // not to the first line, and not to nothing at all.
                      if (editor) editor.commands.focus();
                      else event.currentTarget.blur();
                    } else if (event.key === "Escape") {
                      setTitle(baseName);
                    }
                  }}
                  placeholder="Untitled"
                  spellCheck={false}
                  className="doc-title"
                />
                <PropertiesBlock
                  key={loadId}
                  frontmatter={frontmatter}
                  onChange={onPropertiesChange}
                />
                <div ref={setEditorDom}>
                  <EditorContent editor={editor} />
                </div>
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="grid flex-1 place-items-center">
          <div className="text-center">
            <p className="text-[15px] text-[var(--text-muted)]">
              Select a note to start writing
            </p>
            <p className="mt-2 text-[13px] text-[var(--text-faint)]">
              or press <kbd>⌘N</kbd> for a new one
            </p>
          </div>
        </div>
      )}

      <SelectionToolbar editor={editor} editorDom={editorDom} />
      <LinkPopover editor={editor} editorDom={editorDom} />
      <TableControls editor={editor} />
      <BlockHandles editor={editor} editorDom={editorDom} />
      <CodeBlockLanguage editor={editor} editorDom={editorDom} />
    </main>
  );
}

import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import { useStore } from "../store/useStore";
import { modalOpen } from "../lib/modalFocus";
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
import { headingAtLine, parseHeadings } from "../lib/outline";
import { isImageFile } from "../lib/imagePaste";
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
import { useAutosave } from "./editor/useAutosave";
import { useImageInsert } from "./editor/useImageInsert";
import { useNoteText } from "./editor/useNoteText";
import { useTabState } from "./editor/useTabState";
import { useTitleField } from "./editor/useTitleField";
import { useViewSync } from "./editor/useViewSync";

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
  const view = useStore((s) => s.view);
  const notes = useStore((s) => s.notes);
  const headingRequest = useStore((s) => s.headingRequest);

  const [editorDom, setEditorDom] = useState<HTMLDivElement | null>(null);
  const sourceRef = useRef<SourceHandle>(null);
  // The width lives in the store: the column's drag handles and the settings
  // slider are two controls over the same value.
  const contentWidth = useStore((s) => s.contentWidth);
  const setContentWidth = useStore((s) => s.setContentWidth);
  const tint = useStore((s) => s.tint);
  const [frontmatter, setFrontmatter] = useState("");
  const lastFocus = useRef<"rich" | "source">("rich");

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

  const { baseName, title, setTitle, titleRef, commitTitle } = useTitleField(activePath);

  // Read through a function: the editor is created further down.
  const getEditor = (): Editor | null => editor;

  const { doc, composeText } = useNoteText(getEditor);
  const { cancelAutosave, flushSave, scheduleAutosave } = useAutosave(getEditor, composeText);
  const {
    refreshLiveText,
    syncSourceFromRich,
    flushRichFromSource,
    onSourceChange,
    onPropertiesChange,
  } = useViewSync({
    getEditor,
    doc,
    sourceRef,
    composeText,
    setFrontmatter,
    markDirty,
    cancelAutosave,
    scheduleAutosave,
  });

  const insertImage = useImageInsert(getEditor);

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

  const { lastScroll } = useTabState({
    editor,
    editorDom,
    loadId,
    doc,
    sourceRef,
    composeText,
    cancelAutosave,
    setFrontmatter,
  });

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

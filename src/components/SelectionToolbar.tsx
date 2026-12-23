import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import type { Editor } from "@tiptap/core";
import { spansLines } from "../editor/extensions/CodeBlock";
import { LINK_PREFIX } from "../lib/linkInput";
import { LINK_FIELD_EVENT, linkSelection } from "../lib/linkEdit";
import { LinkField } from "./LinkField";

type Box = { left: number; top: number };

/**
 * A small toolbar over a text selection: bold, italic, strikethrough, inline
 * code and link. It follows the selection and never takes focus from the
 * editor, so the selection survives a click.
 */
export function SelectionToolbar({ editor, editorDom }: { editor: Editor | null; editorDom: HTMLElement | null }) {
  const [box, setBox] = useState<Box | null>(null);
  const [linking, setLinking] = useState(false);
  const [turning, setTurning] = useState(false);
  const [, bump] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const turnMenuRef = useRef<HTMLDivElement>(null);
  const turnButtonRef = useRef<HTMLButtonElement>(null);
  // While the link field is open the toolbar stays, whatever the editor's
  // focus says: the field takes the focus, and the editor reports a blur (and
  // a transaction) before the field has it.
  const linkingRef = useRef(false);
  linkingRef.current = linking;

  useEffect(() => {
    if (!editor) return;
    function update() {
      if (!editor || linkingRef.current) return;
      const { from, to, empty } = editor.state.selection;
      const inCode = editor.isActive("codeBlock");
      if (empty || inCode || !editor.isFocused && !ref.current?.contains(document.activeElement)) {
        if (!ref.current?.contains(document.activeElement)) {
          setBox(null);
          setLinking(false);
          setTurning(false);
        }
        return;
      }
      const start = editor.view.coordsAtPos(from);
      const end = editor.view.coordsAtPos(to);
      setBox({
        left: Math.max(8, Math.min((start.left + end.left) / 2 - 90, window.innerWidth - 220)),
        top: Math.max(8, start.top - 42),
      });
      bump((n) => n + 1);
    }
    // ⌘K over a selection is the Link button.
    function openLinkField() {
      update();
      setTurning(false);
      setLinking(true);
    }
    // A destroyed editor, which useEditor may hand out as the app starts, has
    // no view, and asking for it throws.
    const dom = editorDom && !editor.isDestroyed ? editor.view.dom : null;
    dom?.addEventListener(LINK_FIELD_EVENT, openLinkField);
    editor.on("selectionUpdate", update);
    // ⌘B and friends change marks without moving the selection.
    editor.on("transaction", update);
    // Focus moving into the toolbar (the link field) is not the selection
    // going away: at blur time the field is not focused yet, so look at where
    // the focus is headed instead.
    function onBlur({ event }: { event: FocusEvent }) {
      const next = event.relatedTarget as Node | null;
      if (next && ref.current?.contains(next)) return;
      update();
    }
    editor.on("blur", onBlur);
    editor.on("focus", update);
    return () => {
      dom?.removeEventListener(LINK_FIELD_EVENT, openLinkField);
      editor.off("selectionUpdate", update);
      editor.off("transaction", update);
      editor.off("blur", onBlur);
      editor.off("focus", update);
    };
  }, [editor, editorDom]);

  useEffect(() => {
    if (!turning) return;
    const menu = turnMenuRef.current;
    const checked = menu?.querySelector<HTMLElement>('[aria-checked="true"]');
    const first = menu?.querySelector<HTMLElement>('[role="menuitemradio"]');
    (checked ?? first)?.focus();
    function onDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (
        target &&
        !turnMenuRef.current?.contains(target) &&
        !turnButtonRef.current?.contains(target)
      ) {
        setTurning(false);
      }
    }
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [turning]);

  if (!editor || !box) return null;

  function onTurnMenuKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      setTurning(false);
      turnButtonRef.current?.focus();
      return;
    }
    const items = Array.from(
      turnMenuRef.current?.querySelectorAll<HTMLElement>('[role="menuitemradio"]') ??
        [],
    );
    if (items.length === 0) return;
    if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) {
      event.preventDefault();
      const current = items.indexOf(document.activeElement as HTMLElement);
      const next =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? items.length - 1
            : event.key === "ArrowDown"
              ? (current + 1 + items.length) % items.length
              : (current - 1 + items.length) % items.length;
      items[next]?.focus();
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      const active = document.activeElement as HTMLElement | null;
      if (active?.getAttribute("role") === "menuitemradio") {
        event.preventDefault();
        active.click();
      }
    }
  }

  function run(command: () => void) {
    command();
    bump((n) => n + 1);
  }

  const kinds: { id: string; label: string; active: boolean; apply: () => void }[] = [
    { id: "paragraph", label: "Text", active: editor.isActive("paragraph") && !editor.isActive("bulletList") && !editor.isActive("orderedList") && !editor.isActive("taskList") && !editor.isActive("blockquote"),
      apply: () => editor.chain().focus().clearNodes().run() },
    ...([1, 2, 3, 4, 5, 6] as const).map((level) => ({
      id: `h${level}`,
      label: `Heading ${level}`,
      active: editor.isActive("heading", { level }),
      apply: () => editor.chain().focus().clearNodes().setNode("heading", { level }).run(),
    })),
    { id: "bulletList", label: "Bullet list", active: editor.isActive("bulletList"),
      apply: () => editor.chain().focus().clearNodes().toggleBulletList().run() },
    { id: "orderedList", label: "Numbered list", active: editor.isActive("orderedList"),
      apply: () => editor.chain().focus().clearNodes().toggleOrderedList().run() },
    { id: "taskList", label: "Task list", active: editor.isActive("taskList"),
      apply: () => editor.chain().focus().clearNodes().toggleTaskList().run() },
    { id: "blockquote", label: "Quote", active: editor.isActive("blockquote"),
      apply: () => editor.chain().focus().clearNodes().toggleBlockquote().run() },
    { id: "codeBlock", label: "Code block", active: false,
      // Several blocks go in as their Markdown, which needs their lists intact.
      apply: () => {
        const chain = editor.chain().focus();
        (spansLines(editor.state) ? chain : chain.clearNodes()).setCodeBlock().run();
      } },
  ];
  const current = [...kinds].reverse().find((k) => k.active)?.label ?? "Text";

  const buttons: { id: string; label: string; active: boolean; onClick: () => void; node: React.ReactNode }[] = [
    {
      id: "bold",
      label: "Bold",
      active: editor.isActive("bold"),
      onClick: () => run(() => editor.chain().focus().toggleBold().run()),
      node: <b>B</b>,
    },
    {
      id: "italic",
      label: "Italic",
      active: editor.isActive("italic"),
      onClick: () => run(() => editor.chain().focus().toggleItalic().run()),
      node: <i>i</i>,
    },
    {
      id: "strike",
      label: "Strikethrough",
      active: editor.isActive("strike"),
      onClick: () => run(() => editor.chain().focus().toggleStrike().run()),
      node: <s>S</s>,
    },
    {
      id: "code",
      label: "Inline code",
      active: editor.isActive("code"),
      onClick: () => run(() => editor.chain().focus().toggleCode().run()),
      node: <span className="font-mono text-[12px]">{"</>"}</span>,
    },
  ];

  return (
    <div
      ref={ref}
      role="toolbar"
      aria-label="Format selection"
      data-selection-toolbar
      // Keep the selection: a mousedown here must not move focus off the editor.
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).tagName !== "INPUT") event.preventDefault();
      }}
      className="fixed z-40 flex h-[34px] items-center gap-0.5 rounded-[9px] bg-[var(--btn-primary-bg)] px-1 text-[var(--btn-primary-fg)] shadow-[var(--shadow-menu)]"
      style={{ left: box.left, top: box.top }}
    >
      {linking ? (
        <LinkField
          initial={(editor.getAttributes("link").href as string | undefined) || LINK_PREFIX}
          className="text-[var(--btn-primary-fg)]"
          onSubmit={(value) => {
            linkSelection(editor, value);
            setLinking(false);
          }}
          onCancel={() => {
            setLinking(false);
            editor.commands.focus();
          }}
          // Clicking anywhere else drops the unfinished link.
          onBlur={(event) => {
            if (ref.current?.contains(event.relatedTarget as Node | null)) return;
            setLinking(false);
            if (!editor.isFocused) setBox(null);
          }}
        />
      ) : (
        <>
          <div className="relative">
            <button
              ref={turnButtonRef}
              type="button"
              title="Turn into"
              aria-label="Turn into"
              aria-haspopup="menu"
              aria-expanded={turning}
              aria-controls="selection-turn-into-menu"
              data-format="turn-into"
              onClick={() => setTurning((v) => !v)}
              className="flex h-[26px] items-center gap-1 rounded-[6px] px-2 text-[12px] fmt-btn"
            >
              {current}
              <span aria-hidden className="text-[9px] opacity-70">▾</span>
            </button>
            {turning && (
              <div
                ref={turnMenuRef}
                id="selection-turn-into-menu"
                role="menu"
                aria-label="Turn into"
                onKeyDown={onTurnMenuKeyDown}
                className="block-menu min-w-[170px]"
                style={{ left: box.left, top: box.top + 38, maxHeight: window.innerHeight - box.top - 50, overflowY: "auto" }}
              >
                {kinds.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    role="menuitemradio"
                    tabIndex={-1}
                    aria-checked={k.label === current}
                    data-turn-into={k.id}
                    onClick={() => {
                      k.apply();
                      setTurning(false);
                      bump((n) => n + 1);
                    }}
                    className="block-menu-item"
                  >
                    {k.label}
                    {k.label === current && <span className="ml-auto">✓</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-current opacity-20" />
          {buttons.map((b) => (
            <button
              key={b.id}
              type="button"
              title={b.label}
              aria-label={b.label}
              aria-pressed={b.active}
              data-format={b.id}
              onClick={b.onClick}
              className="grid h-[26px] min-w-7 place-items-center rounded-[6px] px-1.5 text-[13px] fmt-btn"
            >
              {b.node}
            </button>
          ))}
          <button
            type="button"
            title="Link"
            aria-label="Link"
            aria-pressed={editor.isActive("link")}
            data-format="link"
            onClick={() => setLinking(true)}
            className="h-[26px] rounded-[6px] px-2 text-[12px] fmt-btn"
          >
            Link
          </button>
          <button
            type="button"
            title="Clear formatting"
            aria-label="Clear formatting"
            data-format="clear"
            onClick={() => run(() => editor.chain().focus().unsetAllMarks().run())}
            className="grid h-[26px] min-w-7 place-items-center rounded-[6px] px-1.5 text-[13px] fmt-btn"
          >
            <span className="relative">T<sub className="text-[8px]">x</sub></span>
          </button>
        </>
      )}
    </div>
  );
}

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { NodeSelection } from "@tiptap/pm/state";
import { Check, Copy, ExternalLink, Pencil, Unlink } from "lucide-react";
import { LINK_PREFIX } from "../lib/linkInput";
import {
  editLink,
  insertLink,
  EDIT_LINK_EVENT, LINK_FIELD_EVENT,
  linkRangeAt,
  removeLink,
  type LinkRange,
} from "../lib/linkEdit";
import { openHref } from "../lib/linkOpen";
import { LinkField } from "./LinkField";

const HOVER_DELAY = 300;
/** Time to cross the gap from the link to the popover. */
const LEAVE_DELAY = 200;
const GAP = 4;
const MAX_ADDRESS = 44;

/** A long address cut in the middle, so its host and its end both show. */
export function shortAddress(href: string): string {
  if (href.length <= MAX_ADDRESS) return href;
  return `${href.slice(0, 28)}…${href.slice(-15)}`;
}

/** A link, or for the field alone, the caret where one will be inserted. */
type Target = LinkRange | { from: number; to: number; mark: null };

/**
 * Where a link goes, with open, copy, edit and remove: on hover, and while the
 * caret is in it. It never takes the focus by itself; ⌘K opens its field.
 */
export function LinkPopover({ editor, editorDom }: { editor: Editor | null; editorDom: HTMLElement | null }) {
  const [hover, setHover] = useState<LinkRange | null>(null);
  const [caret, setCaret] = useState<LinkRange | null>(null);
  const [field, setField] = useState<Target | null>(null);
  const [copied, setCopied] = useState(false);
  const [moved, setMoved] = useState(0);
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const shown: Target | null = field ?? hover ?? caret;

  const stopTimer = () => window.clearTimeout(timer.current);
  const leave = () => {
    stopTimer();
    timer.current = window.setTimeout(() => setHover(null), LEAVE_DELAY);
  };

  useEffect(() => {
    // While the app starts, useEditor may destroy its first editor and make
    // another; the destroyed one has no view, and asking for it throws.
    if (!editor || editor.isDestroyed || !editorDom) return;
    const ed = editor;
    const dom = ed.view.dom;

    /** The selection toolbar is up, so the popover stays out of its way. */
    const toolbarOpen = () => !ed.state.selection.empty && ed.isFocused;

    function atCaret() {
      const { selection, doc } = ed.state;
      if (!selection.empty || !ed.isFocused) return null;
      return linkRangeAt(doc, selection.head);
    }

    function onTransaction({ transaction }: { transaction: Transaction }) {
      // Typing, or another note: nothing shown still holds.
      if (transaction.docChanged) {
        stopTimer();
        setHover(null);
        setCaret(null);
        setField(null);
      } else if (transaction.selectionSet) {
        stopTimer();
        setHover(null);
        setCaret(atCaret());
      }
    }
    const onFocus = () => setCaret(atCaret());
    function onBlur({ event }: { event: FocusEvent }) {
      if (ref.current?.contains(event.relatedTarget as Node | null)) return;
      setCaret(null);
    }

    function onOver(event: MouseEvent) {
      const link = (event.target as Element).closest?.("a");
      if (!link || !dom.contains(link) || event.buttons) return;
      stopTimer();
      timer.current = window.setTimeout(() => {
        if (!link.isConnected || toolbarOpen()) return;
        const pos = ed.view.posAtDOM(link, 0) + 1;
        setHover(linkRangeAt(ed.state.doc, pos));
      }, HOVER_DELAY);
    }
    function onOut(event: MouseEvent) {
      const link = (event.target as Element).closest?.("a");
      const next = event.relatedTarget as Node | null;
      if (!link || (next && (link.contains(next) || ref.current?.contains(next)))) return;
      leave();
    }

    function onDown() {
      // A press in the text ends the hover; a click follows the link.
      stopTimer();
      setHover(null);
    }

    function onKey(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      if (!event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || key !== "k") return;
      event.preventDefault();
      editLinkHere();
    }

    /** ⌘K, or Edit ▸ Add or Edit Link. */
    function editLinkHere() {
      const { selection, doc } = ed.state;
      const { $from, from, empty } = selection;
      if ($from.parent.type.spec.code) return;
      if (!empty) {
        if (!(selection instanceof NodeSelection)) dom.dispatchEvent(new CustomEvent(LINK_FIELD_EVENT));
        return;
      }
      if ($from.marks().some((m) => m.type.spec.code)) return;
      stopTimer();
      setHover(null);
      setField(linkRangeAt(doc, from) ?? { from, to: from, mark: null });
    }

    ed.on("transaction", onTransaction);
    ed.on("focus", onFocus);
    ed.on("blur", onBlur);
    dom.addEventListener("mouseover", onOver);
    dom.addEventListener("mouseout", onOut);
    dom.addEventListener("mousedown", onDown);
    dom.addEventListener("keydown", onKey);
    dom.addEventListener(EDIT_LINK_EVENT, editLinkHere);
    return () => {
      stopTimer();
      ed.off("transaction", onTransaction);
      ed.off("focus", onFocus);
      ed.off("blur", onBlur);
      dom.removeEventListener("mouseover", onOver);
      dom.removeEventListener("mouseout", onOut);
      dom.removeEventListener("mousedown", onDown);
      dom.removeEventListener("keydown", onKey);
      dom.removeEventListener(EDIT_LINK_EVENT, editLinkHere);
    };
  }, [editor, editorDom]);

  const open = shown !== null;
  useEffect(() => {
    if (!open) return;
    const onScroll = () => setMoved((n) => n + 1);
    function onEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      stopTimer();
      setHover(null);
      setCaret(null);
    }
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    window.addEventListener("keydown", onEscape);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("keydown", onEscape);
    };
  }, [open]);

  useEffect(() => setCopied(false), [shown?.from, shown?.mark]);

  // Below the link, so the line being typed stays readable; above it when
  // there is no room. Out of sight when the link has scrolled away.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!editor || !shown || !el) return;
    const start = editor.view.coordsAtPos(shown.from);
    const end = editor.view.coordsAtPos(shown.to, -1);
    const height = el.offsetHeight || 38;
    const width = el.offsetWidth || 320;
    const below = end.bottom + GAP;
    const top = below + height <= window.innerHeight - 8 ? below : start.top - height - GAP;
    const view = editor.view.dom.closest(".editor-scroll")?.getBoundingClientRect();
    const gone = view && view.height > 0 && (end.bottom < view.top || start.top > view.bottom);
    el.style.top = `${top}px`;
    el.style.left = `${Math.max(8, Math.min(start.left, window.innerWidth - width - 8))}px`;
    el.style.visibility = gone ? "hidden" : "visible";
  }, [editor, shown, moved, field]);

  if (!editor || !shown) return null;

  const href = shown.mark ? String(shown.mark.attrs.href) : "";

  function closeField() {
    setField(null);
    editor!.commands.focus();
  }

  const actions = shown.mark && [
    { label: "Open", icon: ExternalLink, run: (newTab: boolean) => openHref(href, newTab) },
    {
      label: "Copy link",
      icon: copied ? Check : Copy,
      run: () => void navigator.clipboard.writeText(href).then(() => setCopied(true), () => {}),
    },
    { label: "Edit", icon: Pencil, run: () => setField(shown) },
    {
      label: "Remove",
      icon: Unlink,
      run: () => {
        removeLink(editor, shown as LinkRange);
        editor.commands.focus();
      },
    },
  ];

  return (
    <div
      ref={ref}
      className="block-menu link-popover"
      role={field ? "dialog" : "toolbar"}
      aria-label="Link"
      data-link-popover
      onMouseDown={(event) => {
        if ((event.target as HTMLElement).tagName !== "INPUT") event.preventDefault();
      }}
      onMouseEnter={stopTimer}
      onMouseLeave={() => {
        if (hover) leave();
      }}
    >
      {field ? (
        <LinkField
          key={`${field.from}:${href}`}
          initial={href || LINK_PREFIX}
          className="link-popover-field"
          onSubmit={(value) => {
            if (field.mark) editLink(editor, field, value);
            else insertLink(editor, field.from, value);
            closeField();
          }}
          onCancel={closeField}
          onBlur={(event) => {
            // Leaving for another app, to copy an address, keeps the field.
            if (document.activeElement === event.target) return;
            if (!ref.current?.contains(event.relatedTarget as Node | null)) setField(null);
          }}
        />
      ) : (
        actions && (
          <>
            <span className="link-popover-address" title={href}>
              {shortAddress(href)}
            </span>
            {actions.map(({ label, icon: Icon, run }) => (
              <button
                key={label}
                type="button"
                title={label}
                aria-label={label}
                className="link-popover-button"
                onClick={(event) => run(event.metaKey)}
              >
                <Icon size={16} aria-hidden />
              </button>
            ))}
          </>
        )
      )}
    </div>
  );
}

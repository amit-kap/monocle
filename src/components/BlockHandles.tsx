import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import type { Editor } from "@tiptap/react";
import type { Transaction } from "@tiptap/pm/state";
import {
  blockAt,
  blockAtY,
  blockHoverAtPos,
  blockForm,
  deleteBlock,
  dropTargetForY,
  duplicateBlock,
  moveBlockTo,
  moveSibling,
  turnIntoBlock,
  turnIntoOptions,
  TURN_INTO,
  TURN_INTO_MORE,
  type BlockHover,
  type TurnIntoKind,
} from "../editor/blockUtils";
import { MenuCheck } from "./MenuCheck";
import { BlockTypeIcon, LineIcon } from "./blockIcons";
import { MENU_GAP_BELOW, menuTop } from "../lib/placement";

type MenuState = {
  from: number;
  to: number;
  top: number;
  left: number;
  label: string;
  center?: number;
};

type Anchor = Pick<BlockHover, "from" | "to" | "top" | "left" | "label"> & { center?: number };

/** A submenu hangs off its trigger's right edge, flipping when the window ends. */
type SubmenuState = { top: number; left: number };

function HandleIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
      <circle cx="6" cy="4" r="1.2" />
      <circle cx="10" cy="4" r="1.2" />
      <circle cx="6" cy="8" r="1.2" />
      <circle cx="10" cy="8" r="1.2" />
      <circle cx="6" cy="12" r="1.2" />
      <circle cx="10" cy="12" r="1.2" />
    </svg>
  );
}

function MoreBlocksIcon() {
  return (
    <LineIcon>
      <rect x="2.5" y="2.5" width="4.2" height="4.2" rx="1" />
      <rect x="9.3" y="2.5" width="4.2" height="4.2" rx="1" />
      <rect x="2.5" y="9.3" width="4.2" height="4.2" rx="1" />
      <rect x="9.3" y="9.3" width="4.2" height="4.2" rx="1" />
    </LineIcon>
  );
}

function DuplicateIcon() {
  return (
    <LineIcon>
      <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
      <path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
    </LineIcon>
  );
}

function MoveIcon({ direction }: { direction: -1 | 1 }) {
  return (
    <LineIcon>
      {direction === -1 ? (
        <path d="M8 13V3M4.5 6.5 8 3l3.5 3.5" />
      ) : (
        <path d="M8 3v10M4.5 9.5 8 13l3.5-3.5" />
      )}
    </LineIcon>
  );
}

function DeleteIcon() {
  return (
    <LineIcon>
      <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4 4.5l.6 8.2a1.5 1.5 0 0 0 1.5 1.3h3.8a1.5 1.5 0 0 0 1.5-1.3l.6-8.2" />
    </LineIcon>
  );
}

/** The key that does what a menu item does, styled like the sidebar's ⌘N. */
function Shortcut({ keys }: { keys: string }) {
  return (
    <kbd aria-hidden className="ml-auto font-sans text-[11px] text-[var(--text-faint)]">
      {keys}
    </kbd>
  );
}

function ChevronRightIcon() {
  return (
    <svg
      className="block-menu-chevron"
      width="12"
      height="12"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="m6 3.5 4.5 4.5L6 12.5" />
    </svg>
  );
}

export function BlockHandles({
  editor,
  editorDom,
}: {
  editor: Editor | null;
  editorDom: HTMLElement | null;
}) {
  const [hover, setHover] = useState<BlockHover | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [submenu, setSubmenu] = useState<SubmenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  // The menu's height is only known once it is in the DOM, so its `top` is
  // settled after the first render — null until then.
  const [menuY, setMenuY] = useState<number | null>(null);
  const [submenuY, setSubmenuY] = useState<number | null>(null);
  const [dropY, setDropY] = useState<number | null>(null);
  const dragging = useRef(false);
  const handleRef = useRef<HTMLButtonElement>(null);
  const focusSubmenu = useRef(false);
  const moreTriggerRef = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    setMenuY(
      menuTop({
        anchorTop: menu.top,
        height: el.offsetHeight,
        viewportBottom: window.innerHeight,
      }),
    );
  }, [menu]);

  useLayoutEffect(() => {
    const el = submenuRef.current;
    if (!submenu || !el) return;
    setSubmenuY(
      Math.min(
        Math.max(8, submenu.top),
        Math.max(8, window.innerHeight - 8 - el.offsetHeight),
      ),
    );
  }, [submenu]);

  useEffect(() => {
    if (!menu) return;
    const first = menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    first?.focus();
  }, [menu]);

  useEffect(() => {
    if (!submenu || !focusSubmenu.current) return;
    focusSubmenu.current = false;
    submenuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [submenu]);

  useEffect(() => {
    if (!editor || !editorDom) return;
    const dom = editorDom;
    const scroller = dom.closest(".editor-scroll") as HTMLElement | null;

    function onMove(event: MouseEvent) {
      if (dragging.current || menu) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest(".block-handle") || target?.closest(".block-menu")) {
        return;
      }
      if (scroller) {
        const rect = scroller.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        ) {
          setHover(null);
          return;
        }
      }
      setHover((current) => {
        if (current) {
          const withinBand =
            event.clientY >= current.top - 6 &&
            event.clientY <= current.top + current.height + 6;
          // Left of the line: the fold arrow's 24px column and the handle.
          const inGutter = event.clientX <= current.left + 24;
          if (withinBand && inGutter) return current;
        }
        return (
          blockAt(editor!, event.clientX, event.clientY) ??
          blockAtY(editor!, event.clientY)
        );
      });
    }
    function onScroll() {
      setHover(null);
      setMenu(null);
      setSubmenu(null);
      setDropY(null);
    }
    function syncFromCaret() {
      if (dragging.current || menu) return;
      const next = blockHoverAtPos(editor!, editor!.state.selection.from);
      if (next) setHover(next);
    }
    function onWindowMouseDown(event: MouseEvent) {
      const target = event.target as HTMLElement;
      if (!target.closest(".block-menu")) {
        setMenu(null);
        setSubmenu(null);
      }
    }

    // Block positions and rects go stale on any edit (e.g. deleting a block
    // with Backspace), so hide the handle until the mouse moves again.
    function onTransaction({ transaction }: { transaction: Transaction }) {
      if (!transaction.docChanged || dragging.current) return;
      setMenu(null);
      setSubmenu(null);
      if (editor!.isFocused) syncFromCaret();
      else setHover(null);
    }

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mousedown", onWindowMouseDown);
    scroller?.addEventListener("scroll", onScroll);
    editor.on("transaction", onTransaction);
    editor.on("selectionUpdate", syncFromCaret);
    editor.on("focus", syncFromCaret);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mousedown", onWindowMouseDown);
      scroller?.removeEventListener("scroll", onScroll);
      editor.off("transaction", onTransaction);
      editor.off("selectionUpdate", syncFromCaret);
      editor.off("focus", syncFromCaret);
    };
  }, [editor, editorDom, menu]);

  function turnInto(from: number, kind: TurnIntoKind) {
    if (!editor) return;
    turnIntoBlock(editor, from, kind);
    setMenu(null);
    setSubmenu(null);
  }

  function openSubmenu(triggerEl: HTMLElement, byKeyboard = false) {
    if (!menu) return;
    const trigger = triggerEl.getBoundingClientRect();
    const panel = menuRef.current?.getBoundingClientRect();
    const width = panel?.width ?? 200;
    const right = panel?.right ?? trigger.right;
    const left = panel?.left ?? trigger.left;
    setSubmenuY(null);
    focusSubmenu.current = byKeyboard;
    setSubmenu({
      top: trigger.top - 5,
      // Open to the right of the menu, or to its left when the window ends.
      left: right + 4 + width > window.innerWidth - 8 ? left - width - 4 : right + 4,
    });
  }

  function move(from: number, to: number, direction: -1 | 1) {
    if (!editor) return;
    moveSibling(editor, from, to, direction);
    setMenu(null);
  }

  function closeMenu(refocus = true) {
    const handle = handleRef.current;
    setMenu(null);
    setSubmenu(null);
    if (refocus) handle?.focus();
  }

  function openMenuFromKeyboard(anchor: Anchor) {
    setMenuY(null);
    setSubmenu(null);
    setMenu({
      from: anchor.from,
      to: anchor.to,
      top: anchor.top,
      left: anchor.left,
      label: anchor.label,
      center: anchor.center,
    });
  }

  function onMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (submenu) {
        setSubmenu(null);
        moreTriggerRef.current?.focus();
      } else closeMenu();
      return;
    }
    const inSubmenu = Boolean(
      submenu && submenuRef.current?.contains(document.activeElement),
    );
    const root = inSubmenu ? submenuRef.current : menuRef.current;
    const items = Array.from(
      root?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [],
    );
    if (items.length === 0) return;
    if (["ArrowDown", "ArrowUp", "Home", "End", "ArrowRight", "ArrowLeft"].includes(event.key)) {
      const active = document.activeElement as HTMLElement;
      if (event.key === "ArrowRight" && active?.getAttribute("aria-haspopup") === "menu") {
        event.preventDefault();
        openSubmenu(active, true);
        return;
      }
      if (event.key === "ArrowLeft" && inSubmenu) {
        event.preventDefault();
        setSubmenu(null);
        moreTriggerRef.current?.focus();
        return;
      }
      if (inSubmenu && (event.key === "ArrowLeft" || event.key === "ArrowRight")) return;
      event.preventDefault();
      const current = items.indexOf(active);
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
      if (active?.getAttribute("role") === "menuitem") {
        event.preventDefault();
        event.stopPropagation();
        active.click();
      }
    }
  }

  function startDrag(event: ReactMouseEvent<HTMLElement>, anchor: Anchor) {
    if (!editor || event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    let started = false;
    let target: number | null = null;
    // Captured before the move: after a deletion the node's position changes.
    const dragged = editor.state.doc.nodeAt(anchor.from) ?? null;

    function endDrag() {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("keydown", onKey);
      dragging.current = false;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      setDropY(null);
    }

    function onMove(moveEvent: MouseEvent) {
      if (!started) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4) {
          return;
        }
        started = true;
        dragging.current = true;
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      target = dropTargetForY(editor!, moveEvent.clientY, dragged);
      const targetDom =
        target === null ? null : (editor!.view.nodeDOM(target) as HTMLElement | null);
      const rect = targetDom?.getBoundingClientRect();
      setDropY(rect ? rect.top : moveEvent.clientY);
    }

    function onUp() {
      const moved = started;
      endDrag();
      if (moved) {
        if (target !== null) {
          moveBlockTo(editor!, anchor.from, anchor.to, target);
        }
      } else {
        setMenuY(null);
        setMenu({
          from: anchor.from,
          to: anchor.to,
          top: anchor.top,
          left: anchor.left,
          label: anchor.label,
          center: anchor.center,
        });
      }
    }

    function onKey(keyEvent: KeyboardEvent) {
      if (keyEvent.key === "Escape") endDrag();
    }

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("keydown", onKey);
  }

  // The 24px handle centres on the block's first line.
  const anchorCenter = (menu as Anchor | null)?.center ?? hover?.center;
  const handleTop = anchorCenter !== undefined ? anchorCenter - 12 : hover ? hover.top : 0;
  const currentForm = menu && editor ? blockForm(editor, menu.from) : null;
  const allowed = menu && editor ? turnIntoOptions(editor.state.doc.nodeAt(menu.from)) : [];
  const basicOptions = TURN_INTO.filter((o) => allowed.some((a) => a.kind === o.kind));
  const moreOptions = TURN_INTO_MORE.filter((o) => allowed.some((a) => a.kind === o.kind));
  const closeSubmenu = () => setSubmenu(null);

  return (
    <>
      {(hover || menu) &&
        (() => {
          const anchor = menu ?? hover!;
          return (
            <button
              ref={handleRef}
              type="button"
              title="Drag to move, click for menu"
              aria-label="Block options"
              aria-haspopup="menu"
              aria-expanded={Boolean(menu)}
              onMouseDown={(event) => startDrag(event, anchor)}
              onClick={(event) => {
                // Keyboard activation (Enter/Space) arrives as a click with no
                // mouse detail; open the menu where the pointer would.
                if (event.detail === 0) openMenuFromKeyboard(anchor);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && menu) {
                  event.preventDefault();
                  closeMenu();
                }
              }}
              className={`block-handle${menu ? " is-active" : ""}`}
              style={{ top: handleTop, left: anchor.left - 24 }}
            >
              <HandleIcon />
            </button>
          );
        })()}

      {menu && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={menu.label}
          onKeyDown={onMenuKeyDown}
          className="block-menu"
          style={{
            top: menuY ?? menu.top + MENU_GAP_BELOW,
            left: menu.left - 24,
          }}
        >
          <div className="block-menu-label">{menu.label}</div>
          {basicOptions.map((option) => {
            const current = option.form === currentForm;
            return (
              <button
                key={option.label}
                type="button"
                role="menuitem"
                className="block-menu-item"
                onMouseEnter={closeSubmenu}
                onClick={() => turnInto(menu.from, option.kind)}
              >
                <BlockTypeIcon kind={option.kind} />
                {option.label}
                {current && <MenuCheck />}
              </button>
            );
          })}
          {moreOptions.length > 0 && (
            <button
              ref={moreTriggerRef}
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={Boolean(submenu)}
              className={`block-menu-item${submenu ? " is-selected" : ""}`}
              onMouseEnter={(event) => openSubmenu(event.currentTarget)}
              onClick={(event) => openSubmenu(event.currentTarget)}
            >
              <MoreBlocksIcon />
              More blocks
              <ChevronRightIcon />
            </button>
          )}
          {(basicOptions.length > 0 || moreOptions.length > 0) && <div className="block-menu-sep" />}
          <button
            type="button"
            role="menuitem"
            className="block-menu-item"
            aria-keyshortcuts="Meta+D"
            onMouseEnter={closeSubmenu}
            onClick={() => {
              duplicateBlock(editor!, menu.from, menu.to);
              setMenu(null);
            }}
          >
            <DuplicateIcon />
            Duplicate
            <Shortcut keys="⌘D" />
          </button>
          <button
            type="button"
            role="menuitem"
            className="block-menu-item"
            aria-keyshortcuts="Meta+Shift+ArrowUp"
            onMouseEnter={closeSubmenu}
            onClick={() => move(menu.from, menu.to, -1)}
          >
            <MoveIcon direction={-1} />
            Move up
            <Shortcut keys="⌘⇧↑" />
          </button>
          <button
            type="button"
            role="menuitem"
            className="block-menu-item"
            aria-keyshortcuts="Meta+Shift+ArrowDown"
            onMouseEnter={closeSubmenu}
            onClick={() => move(menu.from, menu.to, 1)}
          >
            <MoveIcon direction={1} />
            Move down
            <Shortcut keys="⌘⇧↓" />
          </button>
          <div className="block-menu-sep" />
          <button
            type="button"
            role="menuitem"
            className="block-menu-item is-danger"
            onMouseEnter={closeSubmenu}
            onClick={() => {
              deleteBlock(editor!, menu.from, menu.to);
              setMenu(null);
              setHover(null);
            }}
          >
            <DeleteIcon />
            Delete
          </button>
        </div>
      )}

      {menu && submenu && moreOptions.length > 0 && (
        <div
          ref={submenuRef}
          role="menu"
          aria-label="More blocks"
          onKeyDown={onMenuKeyDown}
          className="block-menu block-submenu"
          style={{ top: submenuY ?? submenu.top, left: submenu.left }}
        >
          {moreOptions.map((option) => (
            <button
              key={option.label}
              type="button"
              role="menuitem"
              className="block-menu-item"
              onClick={() => turnInto(menu.from, option.kind)}
            >
              <BlockTypeIcon kind={option.kind} />
              {option.label}
              {option.form === currentForm && <MenuCheck />}
            </button>
          ))}
        </div>
      )}

      {dropY !== null && (
        <div
          className="drop-line"
          // Only as wide as the note's column, never across the sidebar or panel.
          style={{
            top: dropY - 1,
            left: editorDom?.getBoundingClientRect().left ?? 0,
            width: editorDom?.getBoundingClientRect().width ?? 0,
          }}
          aria-hidden
        />
      )}
    </>
  );
}
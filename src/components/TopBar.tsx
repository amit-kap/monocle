import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../store/useStore";
import { bufferMarkdown, cursorHeadingIndex } from "../lib/editorBuffer";
import { parseHeadings, sectionText } from "../lib/outline";
import { copyFullContents, pathReferenceFor } from "../lib/agentActions";
import { formatTokens, estimateTokens } from "../lib/tokens";
import type { ViewMode } from "../types";
import { COPY_EVENT } from "../lib/appMenu";
import { fitPaneWidths } from "../lib/layout";
import { useWindowWidth } from "../lib/useWindowWidth";
import { PaneToggle } from "./PaneToggle";
import { TabStrip } from "./TabStrip";
import { TrafficLightsSlot } from "./TrafficLightsSlot";
import {
  ChevronDown,
  CodeXmlIcon,
  Columns2Icon,
  CopyIcon,
  TypeIcon,
} from "./icons";

const VIEWS: { id: ViewMode; title: string; icon: typeof TypeIcon }[] = [
  { id: "rich", title: "Rich text", icon: TypeIcon },
  { id: "source", title: "Markdown source", icon: CodeXmlIcon },
  { id: "split", title: "Side by side", icon: Columns2Icon },
];

/**
 * The bar above the note: the tabs on the left; on the right the note's
 * actions (view switch, copy for agent) and, while a side pane is shut, its
 * toggle, at the spot it had inside the pane. Where the note lives shows in
 * the path bar below, or above the note's title while that bar is hidden.
 */
export function TopBar() {
  const home = useStore((s) => s.home);
  const activePath = useStore((s) => s.activePath);
  const leftOpen = useStore((s) => s.leftOpen);
  const rightOpen = useStore((s) => s.rightOpen);
  const toggleLeft = useStore((s) => s.toggleLeft);
  const toggleRight = useStore((s) => s.toggleRight);
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const liveText = useStore((s) => s.liveText);
  const sidebarWidth = useStore((s) => s.sidebarWidth);
  const rightWidth = useStore((s) => s.rightWidth);
  const windowWidth = useWindowWidth();
  const fitted = fitPaneWidths(windowWidth, leftOpen, rightOpen, sidebarWidth, rightWidth);
  const editorWidth =
    windowWidth - (leftOpen ? fitted.sidebar : 0) - (rightOpen ? fitted.right : 0);
  const tight = editorWidth < 360;

  const [copyOpen, setCopyOpen] = useState(false);
  const [reference, setReference] = useState("");
  const [sectionName, setSectionName] = useState("Top of the file");
  const [copied, setCopied] = useState<string | null>(null);
  const copyRef = useRef<HTMLDivElement>(null);
  const flashTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (!copyOpen) return;
    function onDown(event: MouseEvent) {
      if (!copyRef.current?.contains(event.target as Node)) setCopyOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setCopyOpen(false);
    }
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [copyOpen]);

  // Keep the path reference tied to the open note even while the menu is shut,
  // and work out the section name when the menu opens.
  useEffect(() => {
    if (!activePath || !home) {
      setReference("");
      return;
    }
    let cancelled = false;
    setReference("");
    void pathReferenceFor(activePath, home).then((ref) => {
      if (!cancelled) setReference(ref);
    });
    return () => {
      cancelled = true;
    };
  }, [activePath, home]);

  useEffect(() => {
    if (!copyOpen) return;
    const headings = parseHeadings(liveText);
    const index = cursorHeadingIndex();
    setSectionName(headings[index]?.title ?? "Top of the file");
  }, [copyOpen, liveText]);

  const tokens = useMemo(() => estimateTokens(liveText), [liveText]);

  function flash(label: string) {
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    setCopied(label);
    flashTimer.current = window.setTimeout(() => {
      setCopied(null);
      flashTimer.current = null;
    }, 1600);
  }

  async function copy(kind: "path" | "full" | "section") {
    setCopyOpen(false);
    if (!activePath) return;
    try {
      if (kind === "path") {
        const ref = home ? await pathReferenceFor(activePath, home) : reference;
        setReference(ref);
        await navigator.clipboard.writeText(ref);
        flash("Copied path");
      } else if (kind === "full") {
        await copyFullContents(activePath, bufferMarkdown() ?? liveText);
        flash("Copied contents");
      } else {
        const text = bufferMarkdown() ?? liveText;
        const headings = parseHeadings(text);
        const index = cursorHeadingIndex();
        await navigator.clipboard.writeText(
          index >= 0 ? sectionText(text, headings, index) : text,
        );
        flash("Copied section");
      }
    } catch {
      flash("Copy failed");
    }
  }

  const copyRunner = useRef(copy);
  copyRunner.current = copy;
  useEffect(() => {
    const onCopy = (event: Event) =>
      void copyRunner.current((event as CustomEvent<"path" | "full" | "section">).detail);
    window.addEventListener(COPY_EVENT, onCopy);
    return () => window.removeEventListener(COPY_EVENT, onCopy);
  }, []);

  const isNote = Boolean(activePath);

  return (
    <div
      data-tight-topbar={tight || undefined}
      className={`relative flex h-12 shrink-0 items-center border-b border-[var(--border)] ${
        tight ? "gap-1 pr-2" : "gap-2 pr-3"
      }`}
      // With the sidebar shut the traffic lights sit over this bar: a slot
      // reserves their room, and the sidebar toggle takes the spot it had
      // inside the sidebar. In a narrow column the drag spacer steps aside.
      style={{ paddingLeft: leftOpen ? (tight ? 12 : 16) : 12 }}
    >
      <div data-tauri-drag-region className="absolute inset-0" />
      {!leftOpen && (
        <>
          <div className="relative">
            <TrafficLightsSlot />
          </div>
          <div className="relative">
            <PaneToggle side="left" open={false} onClick={toggleLeft} />
          </div>
        </>
      )}
      <TabStrip />
      {/* Room to drag the window by, even when the tabs fill the strip. */}
      {!tight && <div aria-hidden className="w-10 shrink-0" />}
      {copied && (
        <span
          role="status"
          className="relative text-[12px] text-[var(--text-muted)]"
        >
          {copied}
        </span>
      )}

      {/* A folder page hides the note's actions but keeps their room, so the
          tabs don't move when the view changes. */}
      <div
        data-file-actions
        className={`relative flex items-center gap-1 ${isNote ? "" : "invisible"}`}
        aria-hidden={!isNote}
      >
        <div
          role="group"
          aria-label="View"
          className="flex rounded-[7px] bg-[var(--bg-hover-strong)] p-0.5"
        >
          {VIEWS.map(({ id, title, icon: Glyph }) => (
            <button
              key={id}
              type="button"
              title={title}
              aria-label={title}
              aria-pressed={view === id}
              data-view={id}
              onClick={() => setView(id)}
              className={`grid h-6 w-[30px] place-items-center rounded-[5px] ${
                view === id
                  ? "bg-[var(--bg)] text-[var(--text)] shadow-sm"
                  : "text-[var(--text-muted)] hover:text-[var(--text)]"
              }`}
            >
              <Glyph className="size-3.5" />
            </button>
          ))}
        </div>
        <div ref={copyRef} className="relative">
          <button
            type="button"
            title="Copy for agent"
            aria-label="Copy for agent"
            aria-haspopup="menu"
            aria-expanded={copyOpen}
            data-copy-button
            onClick={() => setCopyOpen((v) => !v)}
            className="flex h-7 items-center gap-0.5 rounded-[7px] pl-2 pr-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          >
            <CopyIcon />
            <ChevronDown className="size-3" />
          </button>
          {copyOpen && (
            <div
              role="menu"
              data-copy-menu
              className="block-menu"
              style={{
                position: "absolute",
                right: 0,
                top: 32,
                width: 290,
                zIndex: 40,
              }}
            >
              <div className="block-menu-label">Copy for agent</div>
              <button
                type="button"
                role="menuitem"
                className="block-menu-item"
                onClick={() => void copy("path")}
              >
                <span className="min-w-0">
                  Path reference
                  <code className="block truncate font-mono text-[11px] text-[var(--text)]">
                    {reference}
                  </code>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="block-menu-item"
                onClick={() => void copy("full")}
              >
                <span className="min-w-0">
                  Full contents
                  <span className="block text-[11px] text-[var(--text-faint)]">
                    Wrapped with the filename · ≈ {formatTokens(tokens)} tokens
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                className="block-menu-item"
                onClick={() => void copy("section")}
              >
                <span className="min-w-0">
                  Current section
                  <span className="block truncate text-[11px] text-[var(--text-faint)]">
                    {sectionName}
                  </span>
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
      {!rightOpen && (
        <div className="relative">
          <PaneToggle side="right" open={false} onClick={toggleRight} />
        </div>
      )}
    </div>
  );
}

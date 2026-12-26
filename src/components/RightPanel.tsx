import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { isSaved, useStore } from "../store/useStore";
import { RIGHT_SECTIONS, type RightSection } from "../types";
import { RIGHT_PANEL, clampWidth, fitPaneWidths } from "../lib/layout";
import { useWindowWidth } from "../lib/useWindowWidth";
import { parseHeadings } from "../lib/outline";
import { estimateTokens, formatTokens } from "../lib/tokens";
import {
  diffLines,
  diffStats,
  groupHunks,
  type DiffLine,
  type Hunk,
} from "../lib/diff";
import { linkedFiles, runChecks, type Check } from "../lib/context";
import { LinkIndex } from "../lib/linkIndex";
import { noteIndex } from "../lib/wikiLink";
import { pathExists, readNote } from "../lib/fs";
import { timeAgo } from "../lib/time";
import { baseName } from "../lib/treeView";
import { ChevronDown, ChevronRight } from "./icons";
import { BusyStatus } from "./Spinner";
import { PaneToggle } from "./PaneToggle";
import { ResizeHandle } from "./ResizeHandle";

const LABEL: Record<RightSection, string> = {
  outline: "Outline",
  changes: "Changes",
  context: "Context",
};

const EMPTY: Record<RightSection, string> = {
  outline: "Open a note to see its headings.",
  changes: "Open a note to see changes made outside the app.",
  context: "Open a note to see what an agent loads with it.",
};

function Caption({ left, right }: { left: string; right?: React.ReactNode }) {
  return (
    <div className="flex h-[26px] items-center text-[11px] font-semibold tracking-[0.06em] text-[var(--text-muted)]">
      <span className="flex-1">{left}</span>
      {right}
    </div>
  );
}

function Block({ children, busy }: { children: React.ReactNode; busy?: boolean }) {
  return (
    <div
      aria-busy={busy || undefined}
      className="flex flex-col border-t border-[var(--border)] px-5 pb-4 pt-4 first:border-t-0 first:pt-1"
    >
      {children}
    </div>
  );
}

/** Headings with the tokens in each section, and the problems found in the note. */
function OutlineSection() {
  const open = useStore((s) => s.rightOpen);
  const latest = useStore((s) => s.liveText);
  // A hidden panel does no work: it keeps the text it last showed.
  const shown = useRef(latest);
  if (open) shown.current = latest;
  const liveText = shown.current;
  const activePath = useStore((s) => s.activePath);
  const goToHeading = useStore((s) => s.goToHeading);
  const notes = useStore((s) => s.notes);
  const headings = useMemo(() => parseHeadings(liveText), [liveText]);
  const [checks, setChecks] = useState<Check[]>([]);

  useEffect(() => {
    if (!activePath) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void runChecks(liveText, activePath, pathExists, () => noteIndex(notes)).then((found) => {
        if (!cancelled) setChecks(found);
      });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [liveText, activePath, notes]);

  const smallest = headings.length
    ? Math.min(...headings.map((h) => h.level))
    : 1;

  return (
    <>
      <Block>
        <Caption left="SECTIONS" right="≈ TOKENS" />
        {headings.length === 0 && (
          <p className="text-[13px] text-[var(--text-faint)]">
            No headings yet.
          </p>
        )}
        {headings.map((heading) => (
          <button
            key={`${heading.index}:${heading.line}`}
            type="button"
            data-outline-item
            onClick={() => goToHeading(heading.line, heading.index)}
            style={{ marginLeft: (heading.level - smallest) * 10 }}
            className="flex min-h-7 w-auto items-center border-l-2 border-[var(--border)] pl-3 text-left text-[13px] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          >
            <span className="flex-1 truncate">{heading.title}</span>
            <em className="ml-2 text-[12px] not-italic tabular-nums text-[var(--text-muted)]">
              {formatTokens(heading.tokens)}
            </em>
          </button>
        ))}
      </Block>
      <Block>
        <Caption left="CHECKS" right={String(checks.length)} />
        {checks.length === 0 && (
          <p className="text-[13px] text-[var(--text-muted)]">
            No problems found.
          </p>
        )}
        {checks.map((check, i) => (
          <div
            key={`${check.message}:${i}`}
            data-check
            className="mt-2 flex gap-2 text-[13px] leading-5"
          >
            <span className="mt-[7px] size-1.5 shrink-0 rounded-full bg-[var(--accent)]" />
            <div>
              {check.message}
              {check.section && (
                <small className="block text-[12px] leading-[18px] text-[var(--text-muted)]">
                  {check.section}
                </small>
              )}
            </div>
          </div>
        ))}
      </Block>
    </>
  );
}

/** What an agent loads with this file: its tokens, the files it links to, who links here. */
type CachedTokens = { rev: number; tokens: number };

function ContextSection({
  index,
  cache,
}: {
  index: LinkIndex;
  cache: { current: Map<string, CachedTokens> };
}) {
  const activePath = useStore((s) => s.activePath);
  const liveText = useStore((s) => s.liveText);
  const notes = useStore((s) => s.notes);
  const fileRevs = useStore((s) => s.fileRevs);
  // A hidden panel stays mounted: it does no work until it is shown again.
  const open = useStore((s) => s.rightOpen);
  const [linkedState, setLinkedState] = useState<{ path: string; rows: { path: string; tokens: number }[] }>({
    path: "",
    rows: [],
  });
  const own = useMemo(() => (open ? estimateTokens(liveText) : 0), [open, liveText]);
  const linkKey = useMemo(
    () =>
      open && activePath
        ? linkedFiles(liveText, activePath, () => noteIndex(notes)).join("\n")
        : "",
    [open, liveText, activePath, notes],
  );
  // The path is part of the state so a switch never shows the old note's rows.
  const linked = linkedState.path === activePath ? linkedState.rows : [];
  // The revisions of the linked files only, so a save elsewhere does not rerun it.
  const linkedRevs = linkKey
    ? linkKey
        .split("\n")
        .map((path) => fileRevs[path] ?? 0)
        .join(",")
    : "";

  useEffect(() => {
    if (!open || !activePath) return;
    let cancelled = false;
    const paths = linkKey ? linkKey.split("\n") : [];
    if (paths.length === 0) {
      setLinkedState({ path: activePath, rows: [] });
      return;
    }
    void Promise.all(
      paths.map(async (path) => {
        try {
          // A link to a file that is not there loads nothing.
          if (!(await pathExists(path))) return null;
          const rev = useStore.getState().fileRevs[path] ?? 0;
          const cached = cache.current.get(path);
          if (cached && cached.rev === rev) return { path, tokens: cached.tokens };
          const tokens = estimateTokens(await readNote(path));
          cache.current.set(path, { rev, tokens });
          return { path, tokens };
        } catch {
          return null;
        }
      }),
    ).then((rows) => {
      if (!cancelled) {
        setLinkedState({
          path: activePath,
          rows: rows.filter((r): r is { path: string; tokens: number } => r !== null),
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, activePath, linkKey, linkedRevs, cache]);

  // Who links here comes from the index. It builds in small steps while this
  // section is expanded in an open panel, and stops when either goes away.
  useEffect(() => {
    if (!open) return;
    index.sync(notes, fileRevs);
    const run = new AbortController();
    void index.run(run.signal);
    return () => run.abort();
  }, [open, notes, fileRevs, index]);
  const indexState = useSyncExternalStore(index.subscribe, index.getState);
  // A hidden panel has stopped reading, so it is not waiting on anything.
  const waiting = open && indexState.indexing;
  const backlinks = useMemo(
    () => (open && activePath ? index.backlinks(activePath) : []),
    // The version changes whenever the index may answer differently.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [open, activePath, index, indexState.version],
  );

  if (!activePath) return null;
  const total = own + linked.reduce((sum, f) => sum + f.tokens, 0);

  return (
    <>
      <Block>
        <Caption left="WHAT AN AGENT LOADS" />
        <div className="flex min-h-7 items-center text-[13px]">
          <span className="flex-1 text-[var(--text-muted)]">This file</span>
          <span data-context-own className="tabular-nums">
            {formatTokens(own)}
          </span>
        </div>
        {linked.map((f) => (
          <div
            key={f.path}
            data-context-linked
            className="flex min-h-7 items-center text-[13px]"
          >
            <span className="flex-1 truncate text-[var(--text-muted)]">
              Linked: {baseName(f.path)}
            </span>
            <span className="tabular-nums">{formatTokens(f.tokens)}</span>
          </div>
        ))}
        <div className="flex min-h-7 items-center text-[13px]">
          <span className="flex-1 text-[var(--text-muted)]">Total</span>
          <b data-context-total className="tabular-nums">
            ≈ {formatTokens(total)}
          </b>
        </div>
      </Block>
      <Block busy={waiting}>
        <Caption
          left="LINKED FROM"
          right={
            <BusyStatus
              active={waiting}
              label="Searching"
              className="grid size-4 place-items-center"
              iconClassName="size-3.5"
            />
          }
        />
        {/* Never "none" while the index is still reading: it may not know yet. */}
        {backlinks.length === 0 && !indexState.indexing && (
          <p className="text-[13px] text-[var(--text-muted)]">No other file links here.</p>
        )}
        {backlinks.map((path) => (
          <div
            key={path}
            data-context-backlink
            className="min-h-7 truncate text-[13px] leading-7"
          >
            {baseName(path)}
          </div>
        ))}
      </Block>
      <Block>
        <Caption left="LOCATION" />
        <div className="break-all font-mono text-[12px] leading-[18px]">
          {activePath}
        </div>
      </Block>
    </>
  );
}

/**
 * The open note's changes split into hunks: its outside edit, or for a note
 * git tracks, what changed since the last commit. Empty when there is nothing
 * to compare.
 */
function useHunks(): Hunk[] {
  const open = useStore((s) => s.rightOpen);
  const notice = useStore((s) =>
    s.activePath ? s.changes[s.activePath] : undefined,
  );
  const git = useStore((s) =>
    s.git && s.git.path === s.activePath ? s.git : null,
  );
  const diskText = useStore((s) => s.diskText);
  return useMemo(() => {
    // The hidden panel stays mounted but does no diffing: a git
    // refresh must not chew through a large note nobody is looking at.
    if (!open) return [];
    if (notice) {
      return notice.before !== null
        ? groupHunks(diffLines(notice.before, notice.after))
        : [];
    }
    if (git) return groupHunks(diffLines(git.head ?? "", diskText));
    return [];
  }, [open, notice, git, diskText]);
}

const ACTION_BTN =
  "h-[26px] shrink-0 whitespace-nowrap rounded-md border border-[var(--border-strong)] px-2.5 text-[12px] font-semibold hover:bg-[var(--bg-hover)]";
const PRIMARY_BTN =
  "h-[26px] shrink-0 whitespace-nowrap rounded-md bg-[var(--btn-primary-bg)] px-3 text-[12px] font-semibold text-[var(--btn-primary-fg)] hover:brightness-110 disabled:opacity-40 disabled:hover:brightness-100";
const HUNK_BTN =
  "h-6 rounded-md px-2 text-[12px] font-semibold text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]";

function DiffLineRow({ line }: { line: DiffLine }) {
  return (
    <div
      data-diff-line={line.kind}
      className={
        line.kind === "add"
          ? "text-[var(--diff-add)]"
          : line.kind === "del"
            ? "text-[var(--danger)] line-through decoration-1"
            : "text-[var(--text-muted)]"
      }
    >
      {line.kind === "add" ? "+ " : line.kind === "del" ? "− " : "  "}
      {line.text}
    </div>
  );
}

/** A hunk's lines. Memoised so a save state flip does not redraw a long diff. */
const HunkLines = memo(function HunkLines({ lines }: { lines: DiffLine[] }) {
  return (
    <div className="whitespace-pre-wrap px-3 pb-2 font-mono text-[12px] leading-5">
      {lines.map((line, i) => (
        <DiffLineRow key={i} line={line} />
      ))}
    </div>
  );
});

// Stays at the bottom of the Changes section while the hunks above it scroll past.
const FOOTER =
  "sticky bottom-0 flex gap-2 border-t border-[var(--border)] bg-[var(--bg-sidebar)] px-5 py-3";

/**
 * An outside edit to the open file. Each change is its own row, collapsible,
 * with its own Keep and Revert; the Keep all / Revert all bar stays in reach
 * while they scroll. `hunks` come from the panel, which already counted them.
 */
function ChangesSection({ hunks }: { hunks: Hunk[] }) {
  const activePath = useStore((s) => s.activePath);
  const notice = useStore((s) =>
    s.activePath ? s.changes[s.activePath] : undefined,
  );
  const diskText = useStore((s) => s.diskText);
  const typed = useStore((s) => !isSaved(s.status));
  const keepChange = useStore((s) => s.keepChange);
  const revertChange = useStore((s) => s.revertChange);
  const keepHunk = useStore((s) => s.keepHunk);
  const revertHunk = useStore((s) => s.revertHunk);
  const git = useStore((s) =>
    s.git && s.git.path === s.activePath ? s.git : null,
  );
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());

  // Hunks renumber after each keep or revert, so folds start over.
  useEffect(() => setCollapsed(new Set()), [notice]);

  if (!activePath) return null;
  // An outside edit that met unsaved edits is settled first, even in a repository.
  // Keyed by note so a half-typed commit message does not follow to the next one.
  if (!notice && git) return <GitChanges key={activePath} hunks={hunks} />;
  if (!notice) {
    return (
      <Block>
        <p className="text-[13px] text-[var(--text-muted)]">
          No changes since you opened this file.
        </p>
      </Block>
    );
  }
  const unsaved = notice.clash || typed || diskText !== notice.after;

  function toggle(index: number) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  return (
    <div>
      <div className="px-5 pt-1" data-changes-header>
        <Caption left={notice.gone ? "DELETED OR MOVED ON DISK" : "CHANGED ON DISK"} />
        <p className="text-[13px] leading-5">
          {notice.gone
            ? `This note was deleted or moved outside the app ${timeAgo(notice.at)}.`
            : `Edited outside the app ${timeAgo(notice.at)}.`}
        </p>
        {notice.gone && typed && (
          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
            Revert all writes the note back with what you typed. Keep all closes it and drops that
            typing.
          </p>
        )}
        {!notice.gone && unsaved && (
          <p className="mt-1 text-[12px] leading-[18px] text-[var(--text-muted)]">
            {notice.clash
              ? "You have unsaved edits. Keep all loads the outside version and replaces them. Revert all saves your edits over it."
              : "Keep all keeps the outside edit and what you typed since. Revert all takes out only the outside edit."}
          </p>
        )}
      </div>

      {/* The footer is bounded by this box, so it never covers the summary. */}
      <div>
        <div data-diff className="px-5 py-3">
          {hunks.length === 0 && (
            <p className="text-[13px] text-[var(--text-muted)]">
              No earlier version to compare.
            </p>
          )}
          {hunks.map((hunk) => (
            <HunkRow
              key={`${notice.at}:${hunk.index}:${hunk.line}`}
              hunk={hunk}
              open={!collapsed.has(hunk.index)}
              onToggle={() => toggle(hunk.index)}
              actions={
                !unsaved && !notice.gone ? (
                  <>
                    <button
                      type="button"
                      data-keep-hunk
                      aria-label={`Keep changes at line ${hunk.line}`}
                      onClick={() => keepHunk(activePath, hunk.index)}
                      className={HUNK_BTN}
                    >
                      Keep
                    </button>
                    <button
                      type="button"
                      data-revert-hunk
                      aria-label={`Revert changes at line ${hunk.line}`}
                      onClick={() => void revertHunk(activePath, hunk.index)}
                      className={HUNK_BTN}
                    >
                      Revert
                    </button>
                  </>
                ) : undefined
              }
            />
          ))}
        </div>

        <div data-changes-footer className={FOOTER}>
          <button
            type="button"
            data-keep-change
            onClick={() => void keepChange(activePath)}
            className={ACTION_BTN}
          >
            Keep all
          </button>
          <button
            type="button"
            data-revert-change
            onClick={() => void revertChange(activePath)}
            className={ACTION_BTN}
          >
            Revert all
          </button>
        </div>
      </div>
    </div>
  );
}

/** One hunk: a collapsible header with its actions, then its lines. */
function HunkRow({
  hunk,
  open,
  onToggle,
  actions,
}: {
  hunk: Hunk;
  open: boolean;
  onToggle: () => void;
  actions?: React.ReactNode;
}) {
  return (
    <div
      data-hunk={hunk.index}
      className="mb-2 rounded-lg bg-[var(--bg-hover-strong)]"
    >
      <div className="flex h-8 items-center gap-1 pl-1 pr-1">
        <button
          type="button"
          data-hunk-toggle
          aria-expanded={open}
          onClick={onToggle}
          className="flex h-6 min-w-0 flex-1 items-center gap-1 rounded-md px-1 text-left text-[12px] hover:bg-[var(--bg-hover)]"
        >
          {open ? (
            <ChevronDown className="size-3.5 shrink-0 text-[var(--text-muted)]" />
          ) : (
            <ChevronRight className="size-3.5 shrink-0 text-[var(--text-muted)]" />
          )}
          <span className="font-semibold">Line {hunk.line}</span>
          <span className="ml-1 tabular-nums text-[var(--text-muted)]">
            {hunk.added > 0 && `+${hunk.added}`}
            {hunk.added > 0 && hunk.removed > 0 && " "}
            {hunk.removed > 0 && `−${hunk.removed}`}
          </span>
        </button>
        {actions}
      </div>
      {open && <HunkLines lines={hunk.lines} />}
    </div>
  );
}

/**
 * A note git tracks: what changed since the last commit, whoever changed it.
 * Discard puts it back to the commit, Commit commits this note alone, and Push
 * sends the branch's commits to the remote.
 */
function GitChanges({ hunks }: { hunks: Hunk[] }) {
  const git = useStore((s) => s.git)!;
  const diskText = useStore((s) => s.diskText);
  const status = useStore((s) => s.status);
  const busy = useStore((s) => s.gitBusy);
  const commitNote = useStore((s) => s.commitNote);
  const discardNote = useStore((s) => s.discardNote);
  const discardGitHunk = useStore((s) => s.discardGitHunk);
  const pushNote = useStore((s) => s.pushNote);
  const pullNote = useStore((s) => s.pullNote);
  const [message, setMessage] = useState("");
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());

  // Hunks renumber after each discard or commit, so folds start over.
  useEffect(() => setCollapsed(new Set()), [git.head, diskText]);

  const unsaved = status === "dirty" || status === "saving";
  const changed = git.head !== diskText || unsaved;
  const isNew = git.head === null;
  const canCommit = changed && message.trim() !== "" && busy === null;
  // A detached HEAD has no branch to push or set upstream on.
  const canPush = git.remote && git.branch !== null && git.ahead > 0;
  const canPull = git.remote && git.behind > 0;

  async function commit() {
    if (!canCommit) return;
    if (await commitNote(message)) setMessage("");
  }

  function toggle(index: number) {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  return (
    <div data-git-changes>
      <div className="px-5 pt-1" data-changes-header>
        <Caption left="UNCOMMITTED" right={git.branch ?? "detached HEAD"} />
        <p className="text-[13px] leading-5" data-git-summary>
          {!changed
            ? "No changes since the last commit."
            : isNew
              ? "New note, never committed."
              : "Changed since the last commit."}
        </p>
      </div>

      <div>
        <div data-diff className="px-5 py-3">
          {hunks.map((hunk) => (
            <HunkRow
              key={`${hunk.index}:${hunk.line}`}
              hunk={hunk}
              open={!collapsed.has(hunk.index)}
              onToggle={() => toggle(hunk.index)}
              actions={
                !unsaved && !isNew && busy === null ? (
                  <button
                    type="button"
                    data-discard-hunk
                    aria-label={`Discard changes at line ${hunk.line}`}
                    onClick={() => void discardGitHunk(hunk.index)}
                    className={HUNK_BTN}
                  >
                    Discard
                  </button>
                ) : undefined
              }
            />
          ))}
        </div>

        {(changed || canPush || canPull) && (
          <div data-changes-footer className={`${FOOTER} flex-col`}>
            {changed && (
              <input
                data-commit-message
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void commit();
                  }
                }}
                placeholder="Commit message"
                aria-label="Commit message"
                className="h-[30px] w-full rounded-md border border-[var(--border-strong)] bg-transparent px-2.5 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
              />
            )}
            <div className="flex flex-wrap items-center gap-2">
              {changed && !isNew && (
                <button
                  type="button"
                  data-discard-change
                  disabled={busy !== null}
                  onClick={() => void discardNote()}
                  className={ACTION_BTN}
                >
                  Discard all
                </button>
              )}
              <div className="ml-auto flex flex-wrap items-center gap-2">
                {canPull && (
                  <button
                    type="button"
                    data-pull
                    disabled={busy !== null}
                    onClick={() => void pullNote()}
                    className={ACTION_BTN}
                  >
                    {busy === "pull" ? "Pulling…" : `Pull (${git.behind})`}
                  </button>
                )}
                {canPush && (
                  <button
                    type="button"
                    data-push
                    disabled={busy !== null}
                    onClick={() => void pushNote()}
                    className={ACTION_BTN}
                  >
                    {busy === "push" ? "Pushing…" : `Push (${git.ahead})`}
                  </button>
                )}
                {changed && (
                  <button
                    type="button"
                    data-commit
                    disabled={!canCommit}
                    onClick={() => void commit()}
                    className={PRIMARY_BTN}
                  >
                    {busy === "commit" ? "Committing…" : "Commit"}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** Lines added and removed, for the status bar's notice. */
export function changeSummary(before: string | null, after: string): string {
  if (before === null) return "changed";
  const { added, removed } = diffStats(diffLines(before, after));
  const parts: string[] = [];
  if (added) parts.push(`${added} ${added === 1 ? "line" : "lines"} added`);
  if (removed)
    parts.push(`${removed} ${removed === 1 ? "line" : "lines"} removed`);
  return parts.join(", ") || "changed";
}

/**
 * The inspector on the right: Outline, Changes and Context, stacked as sections
 * that each collapse on their own. Resizable from its left edge between 220 and
 * 460px, and collapsible. All of these choices are remembered.
 */
export function RightPanel() {
  const open = useStore((s) => s.rightOpen);
  const leftOpen = useStore((s) => s.leftOpen);
  const width = useStore((s) => s.rightWidth);
  const sidebarWidth = useStore((s) => s.sidebarWidth);
  const setWidth = useStore((s) => s.setRightWidth);
  const windowWidth = useWindowWidth();
  const fitted = fitPaneWidths(windowWidth, leftOpen, open, sidebarWidth, width);
  const sections = useStore((s) => s.rightSections);
  const request = useStore((s) => s.sectionRequest);
  const toggleRight = useStore((s) => s.toggleRight);
  const toggleSection = useStore((s) => s.toggleSection);
  const activePath = useStore((s) => s.activePath);
  const hasChange = useStore((s) =>
    Boolean(s.activePath && s.changes[s.activePath]),
  );
  // One diff serves the header's count and the section's rows.
  const hunks = useHunks();
  const hunkCount = hunks.length;
  // Kept at the panel level so switching notes or folding reuses what was read.
  const tokenCache = useRef(new Map<string, CachedTokens>());
  const [linkIndex] = useState(() => new LinkIndex({ read: readNote }));
  const [resizing, setResizing] = useState(false);

  function startResize(startX: number) {
    const startWidth = fitted.right;
    setResizing(true);
    function onMove(event: MouseEvent) {
      // The handle is on the left edge, so dragging left widens the panel.
      const next = startWidth - (event.clientX - startX);
      setWidth(clampWidth(next, RIGHT_PANEL.min, RIGHT_PANEL.max));
    }
    function onUp() {
      setResizing(false);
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

  // A section something asked for is already in view, since every header is:
  // show its content from the top.
  const sectionsBox = useRef<HTMLDivElement>(null);
  const answered = useRef(request.n);
  useEffect(() => {
    if (answered.current === request.n) return;
    answered.current = request.n;
    const body = sectionsBox.current?.querySelector(`#right-section-${request.id}`);
    if (body) body.scrollTop = 0;
  }, [request]);

  /** A section's grid row. 33px is the header and its border. */
  function row(id: RightSection) {
    if (!sections[id]) return "max-content";
    const min = id === "changes" ? "var(--changes-min, 33px)" : "33px";
    return `minmax(${min}, max-content)`;
  }

  function content(id: RightSection) {
    if (!activePath) {
      return (
        <Block>
          <p className="text-[13px] leading-5 text-[var(--text-faint)]">{EMPTY[id]}</p>
        </Block>
      );
    }
    if (id === "outline") return <OutlineSection />;
    if (id === "changes") return <ChangesSection hunks={hunks} />;
    return <ContextSection index={linkIndex} cache={tokenCache} />;
  }

  return (
    <aside
      className="relative h-full shrink-0 bg-[var(--bg-sidebar)] motion-reduce:!transition-none"
      style={{
        width: open ? fitted.right : 0,
        visibility: open ? "visible" : "hidden",
        transition: resizing
          ? "none"
          : `width 200ms ease, visibility 0s linear ${open ? 0 : 200}ms`,
      }}
      aria-label="Inspector"
      aria-hidden={!open}
      inert={!open}
    >
      <div className="h-full overflow-hidden">
        <div className="flex h-full flex-col" style={{ width: open ? fitted.right : width }}>
          <div className="relative flex h-12 shrink-0 items-center gap-0.5 border-b border-[var(--border)] px-3">
            <div data-tauri-drag-region className="absolute inset-0" />
            <div className="relative ml-auto">
              <PaneToggle side="right" open onClick={toggleRight} />
            </div>
          </div>

          {/* The panel never scrolls. Every header stays put and the open
              sections share the height left, each scrolling its own content.
              Each is a grid row from its header up to its content's height:
              the spare height is dealt out equally, so a short section stops
              at its content and the long ones split the rest. (WebKit sizes
              a flex item with `max-height: max-content` to its header only.)
              With a commit box, Changes starts taller to keep room for it. */}
          <div
            ref={sectionsBox}
            className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start overflow-hidden has-[[data-commit-message]]:[--changes-min:129px]"
            style={{ gridTemplateRows: RIGHT_SECTIONS.map(row).join(" ") }}
          >
            {RIGHT_SECTIONS.map((id) => {
              const expanded = sections[id];
              const Chevron = expanded ? ChevronDown : ChevronRight;
              return (
                <div
                  key={id}
                  data-right-section={id}
                  className="flex min-h-0 flex-col border-b border-[var(--border)]"
                >
                  <h2 className="shrink-0">
                    <button
                      type="button"
                      id={`right-header-${id}`}
                      data-section={id}
                      aria-expanded={expanded}
                      aria-controls={`right-section-${id}`}
                      onClick={() => toggleSection(id)}
                      className="flex h-8 w-full items-center gap-2 px-3 text-left text-[12px] font-semibold text-[var(--text)] hover:bg-[var(--bg-hover)]"
                    >
                      <Chevron className="size-3.5 shrink-0 text-[var(--text-muted)]" />
                      {id === "changes" && hunkCount > 0
                        ? `${LABEL[id]} (${hunkCount})`
                        : LABEL[id]}
                      {id === "changes" && hasChange && hunkCount === 0 && (
                        <span
                          className="size-1.5 rounded-full bg-[var(--accent)]"
                          data-changes-dot
                        />
                      )}
                    </button>
                  </h2>
                  {/* A collapsed section is not mounted, so it does no work.
                      Focusable so the arrow keys can scroll it. */}
                  <div
                    id={`right-section-${id}`}
                    role="region"
                    aria-labelledby={`right-header-${id}`}
                    hidden={!expanded}
                    tabIndex={0}
                    className="min-h-0 overflow-y-auto focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent)]"
                  >
                    {expanded && content(id)}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {open && (
        <ResizeHandle
          style={{ left: 0 }}
          onResizeStart={(event) => startResize(event.clientX)}
          onReset={() => setWidth(RIGHT_PANEL.default)}
        />
      )}
    </aside>
  );
}

import { scanLinkedFiles, type Scanned } from "./context";
import { noteIndex, pathKey, targetKey } from "./wikiLink";

// Who links to whom, for the Context section. Per note it keeps only the revision
// read, the resolved links and the names its wiki links give, never the text,
// so 26,000 notes stay small. Wiki names are resolved when asked, so a note
// added, renamed or removed moves them without reading anything again.
// Built in small steps: reads run a few at a time and the work yields to the
// event loop after a time budget, so no step blocks the UI.

type Entry = { rev: number; links: readonly string[] | null; wiki: readonly string[] };

const NONE: readonly string[] = [];

export type LinkIndexOptions = {
  read: (path: string) => Promise<string>;
  /** Milliseconds, for the time budget. */
  now?: () => number;
  /** Gives the event loop a turn: a macrotask, not a microtask. */
  yieldNow?: () => Promise<void>;
  /** How long one slice of work may run before it yields. */
  budgetMs?: number;
  /** Reads in flight at once. */
  concurrency?: number;
};

export type LinkIndexState = { version: number; indexing: boolean };

/** Resolves on a later macrotask. MessageChannel is not clamped like a timer. */
export function nextMacrotask(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel === "undefined") {
      setTimeout(resolve, 0);
      return;
    }
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}

export class LinkIndex {
  private readonly read: (path: string) => Promise<string>;
  private readonly now: () => number;
  private readonly yieldNow: () => Promise<void>;
  private readonly budgetMs: number;
  private readonly concurrency: number;
  /** path → what was read at that revision. Absent: not read yet. */
  private entries = new Map<string, Entry>();
  /** path → the revision it should be at. The notes the index covers. */
  private want = new Map<string, number>();
  /** target → the notes that link to it. */
  private from = new Map<string, Set<string>>();
  /** base name → the notes with a wiki link naming it. */
  private named = new Map<string, Set<string>>();
  /** The notes as last synced: what wiki links resolve against. */
  private notes: readonly { path: string }[] = [];
  /** Paths to read, in order. */
  private queue = new Set<string>();
  private running = 0;
  /** Time used since the last yield. Waiting on a read does not count. */
  private spent = 0;
  private lastNotify = 0;
  private listeners = new Set<() => void>();
  private synced = false;
  private state: LinkIndexState = { version: 0, indexing: true };

  constructor(options: LinkIndexOptions) {
    this.read = options.read;
    this.now = options.now ?? (() => performance.now());
    this.yieldNow = options.yieldNow ?? nextMacrotask;
    this.budgetMs = options.budgetMs ?? 8;
    this.concurrency = options.concurrency ?? 4;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** A new object whenever the answers may have changed. */
  getState = (): LinkIndexState => this.state;

  /** True while some note is not indexed yet. Backlinks may be missing then. */
  get indexing(): boolean {
    return !this.synced || this.queue.size > 0 || this.running > 0;
  }

  /** The notes that link to `target`, sorted. The note itself is not one. */
  backlinks(target: string): string[] {
    const out = new Set(this.from.get(target));
    const key = pathKey(target);
    const naming = this.named.get(key);
    if (naming) {
      const notes = noteIndex(this.notes);
      for (const path of naming) {
        const names = this.entries.get(path)?.wiki ?? NONE;
        if (names.some((n) => targetKey(n) === key && notes.resolve(n, path) === target)) {
          out.add(path);
        }
      }
    }
    out.delete(target);
    return [...out].sort();
  }

  /**
   * Match the index to the notes now on disk: drop the ones that are gone and
   * queue the new ones and those whose revision changed. Reads nothing.
   */
  sync(notes: readonly { path: string }[], revs: Readonly<Record<string, number>>): void {
    const next = new Map<string, number>();
    for (const note of notes) next.set(note.path, revs[note.path] ?? 0);
    // A note added or gone can move where a wiki link points.
    let changed = notes !== this.notes && this.named.size > 0;
    this.notes = notes;
    for (const path of this.want.keys()) {
      if (next.has(path)) continue;
      this.drop(path);
      changed = true;
    }
    for (const [path, rev] of next) {
      const entry = this.entries.get(path);
      if (entry?.rev === rev) continue;
      this.queue.add(path);
    }
    this.want = next;
    this.synced = true;
    if (changed) this.touch();
  }

  /**
   * Read and index what is queued, until done or `signal` aborts. What was
   * finished stays, so the next run carries on. Failed reads are tried once
   * more at the start of a run, never in a loop.
   */
  async run(signal: AbortSignal): Promise<void> {
    for (const [path, entry] of this.entries) {
      if (entry.links === null && this.want.has(path)) this.queue.add(path);
    }
    this.spent = 0;
    this.touch();
    const workers: Promise<void>[] = [];
    for (let i = 0; i < this.concurrency; i++) workers.push(this.work(signal));
    try {
      await Promise.all(workers);
    } finally {
      this.touch();
    }
  }

  private async work(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const path = this.queue.values().next().value;
      if (path === undefined) return;
      this.queue.delete(path);
      const rev = this.want.get(path);
      // Dropped by a sync after it was queued, or already read.
      const entry = this.entries.get(path);
      if (rev === undefined || (entry?.rev === rev && entry.links !== null)) continue;
      this.running++;
      try {
        await this.index(path, rev, signal);
      } finally {
        this.running--;
      }
    }
  }

  private async index(path: string, rev: number, signal: AbortSignal): Promise<void> {
    let links: readonly string[] | null = null;
    let wiki: readonly string[] = NONE;
    try {
      const text = await this.read(path);
      const found = signal.aborted ? undefined : await this.parse(text, path, signal);
      if (found === undefined) {
        // Stopped before it was done: it is tried again next run, unless a
        // newer run has read it meanwhile.
        if (!this.isCurrent(path)) this.queue.add(path);
        return;
      }
      links = found.links.length ? found.links : NONE;
      if (found.wiki.length) wiki = found.wiki;
    } catch {
      // Unreadable: it cannot be said to link anywhere.
    }
    // A stopped run's late read never replaces what a newer run stored.
    if (signal.aborted && this.isCurrent(path)) return;
    // A sync that moved the revision on while this ran makes it stale.
    if (this.want.get(path) !== rev) {
      if (this.want.has(path)) this.queue.add(path);
      return;
    }
    this.store(path, { rev, links, wiki });
    await this.pause(signal);
  }

  /** The links of one note, pausing between slices. Undefined when aborted. */
  private async parse(
    text: string,
    path: string,
    signal: AbortSignal,
  ): Promise<Scanned | undefined> {
    const steps = scanLinkedFiles(text, path);
    for (;;) {
      const start = this.now();
      const step = steps.next();
      this.spent += this.now() - start;
      if (step.done) return step.value;
      if (await this.pause(signal)) return undefined;
    }
  }

  /** After a step: yield when the slice has used its time. True when aborted. */
  private async pause(signal: AbortSignal): Promise<boolean> {
    if (this.spent >= this.budgetMs) {
      this.spent = 0;
      if (this.now() - this.lastNotify >= 250) this.touch();
      await this.yieldNow();
    }
    return signal.aborted;
  }

  /** Read at the wanted revision, or no longer wanted at all. */
  private isCurrent(path: string): boolean {
    const rev = this.want.get(path);
    if (rev === undefined) return true;
    const entry = this.entries.get(path);
    return entry !== undefined && entry.rev === rev && entry.links !== null;
  }

  private store(path: string, entry: Entry): void {
    this.unlink(path);
    this.entries.set(path, entry);
    if (entry.links) {
      for (const target of entry.links) {
        let sources = this.from.get(target);
        if (!sources) this.from.set(target, (sources = new Set()));
        sources.add(path);
      }
    }
    for (const name of entry.wiki) {
      const key = targetKey(name);
      let sources = this.named.get(key);
      if (!sources) this.named.set(key, (sources = new Set()));
      sources.add(path);
    }
  }

  private unlink(path: string): void {
    const old = this.entries.get(path);
    if (!old?.links) return;
    for (const target of old.links) {
      const sources = this.from.get(target);
      sources?.delete(path);
      if (sources?.size === 0) this.from.delete(target);
    }
    for (const name of old.wiki) {
      const key = targetKey(name);
      const sources = this.named.get(key);
      sources?.delete(path);
      if (sources?.size === 0) this.named.delete(key);
    }
  }

  private drop(path: string): void {
    this.unlink(path);
    this.entries.delete(path);
    this.queue.delete(path);
  }

  private touch(): void {
    this.lastNotify = this.now();
    this.state = { version: this.state.version + 1, indexing: this.indexing };
    for (const listener of this.listeners) listener();
  }
}

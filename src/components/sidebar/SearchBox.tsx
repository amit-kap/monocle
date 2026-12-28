import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import { SearchGlyph, XIcon } from "../icons";
import { BusyStatus } from "../Spinner";

type SearchBoxProps = {
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  query: string;
  setQuery: (query: string) => void;
  pending: boolean;
  onSearchKeyDown: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  closeSearch: () => void;
};

/** The Search button, or once it is open the box with its Close button. */
export function SearchBox({
  searchOpen,
  setSearchOpen,
  searchRef,
  query,
  setQuery,
  pending,
  onSearchKeyDown,
  closeSearch,
}: SearchBoxProps) {
  return !searchOpen ? (
    <button
      type="button"
      data-search-button
      title="Search (⌘P)"
      onClick={() => setSearchOpen(true)}
      className="flex h-8 w-full items-center gap-2 rounded-[var(--radius)] px-2 text-left text-[13px] text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
    >
      <SearchGlyph className="size-4 shrink-0" />
      <span className="min-w-0 flex-1 truncate">Search</span>
    </button>
  ) : (
    <div className="flex items-center gap-1">
      <div className="relative min-w-0 flex-1">
        <BusyStatus
          active={pending}
          label="Searching"
          idle={<SearchGlyph className="size-3.5" />}
          iconClassName="size-3.5"
          className="pointer-events-none absolute left-2.5 top-1/2 grid size-3.5 -translate-y-1/2 place-items-center text-[var(--text-faint)]"
        />
        <input
          ref={searchRef}
          data-search
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          onKeyDown={onSearchKeyDown}
          placeholder="Search"
          aria-label="Search"
          className="h-8 w-full rounded-[var(--radius)] border border-transparent bg-[var(--bg-active)] pl-8 pr-8 text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-faint)] focus:border-[var(--accent)]"
        />
        {query && (
          <button
            type="button"
            title="Clear search"
            aria-label="Clear search"
            data-search-clear
            onClick={() => {
              setQuery("");
              searchRef.current?.focus();
            }}
            className="absolute right-1 top-1/2 grid size-6 -translate-y-1/2 place-items-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
          >
            <XIcon className="size-3.5" />
          </button>
        )}
      </div>
      <button
        type="button"
        data-search-close
        onClick={closeSearch}
        className="h-8 shrink-0 rounded-[var(--radius)] px-2 text-[13px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"
      >
        Close
      </button>
    </div>
  );
}

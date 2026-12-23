import { useState, type FocusEvent } from "react";
import { LINK_PREFIX } from "../lib/linkInput";

/** The address field, in the selection toolbar and in the link popover. */
export function LinkField({
  initial,
  className,
  onSubmit,
  onCancel,
  onBlur,
}: {
  initial: string;
  className: string;
  onSubmit: (value: string) => void;
  onCancel: () => void;
  onBlur: (event: FocusEvent<HTMLInputElement>) => void;
}) {
  const [url, setUrl] = useState(initial);
  return (
    <input
      autoFocus
      value={url}
      placeholder="Paste a link"
      // The caret starts after the prefix; a pasted address replaces it.
      onFocus={(event) => {
        const end = event.currentTarget.value.length;
        event.currentTarget.setSelectionRange(end, end);
      }}
      onPaste={(event) => {
        const pasted = event.clipboardData.getData("text").trim();
        if (url === LINK_PREFIX && /^[a-z][a-z0-9+.-]*:/i.test(pasted)) {
          event.preventDefault();
          setUrl(pasted);
        }
      }}
      aria-label="Link address"
      spellCheck={false}
      onChange={(event) => setUrl(event.currentTarget.value)}
      onBlur={onBlur}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          onSubmit(url);
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onCancel();
        }
      }}
      className={`h-[28px] w-[200px] rounded-[6px] bg-transparent px-2 text-[13px] outline-none placeholder:opacity-60 ${className}`}
    />
  );
}

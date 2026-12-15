import { useState, type CSSProperties, type ReactNode } from "react";
import { getStoredTheme, storeTheme, type Theme } from "../lib/theme";
import { TINTS } from "../lib/tint";
import { CONTENT } from "../lib/layout";
import { useStore } from "../store/useStore";

function MonitorIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="size-3.5" aria-hidden>
      <rect
        x="2"
        y="3"
        width="20"
        height="14"
        rx="2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 21h8M12 17v4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="size-3.5" aria-hidden>
      <circle cx="12" cy="12" r="4" stroke="currentColor" strokeWidth="2" />
      <path
        d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" className="size-3.5" aria-hidden>
      <path
        d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

const THEME_OPTIONS: { value: Theme; label: string; icon: ReactNode }[] = [
  { value: "system", label: "System theme", icon: <MonitorIcon /> },
  { value: "light", label: "Light theme", icon: <SunIcon /> },
  { value: "dark", label: "Dark theme", icon: <MoonIcon /> },
];

/** Theme, page tint and page width, shown in the Settings window. */
export function AppearanceControls() {
  const [theme, setTheme] = useState<Theme>(getStoredTheme);
  const tint = useStore((s) => s.tint);
  const setTint = useStore((s) => s.setTint);
  const contentWidth = useStore((s) => s.contentWidth);
  const setContentWidth = useStore((s) => s.setContentWidth);
  // Page tint and page width describe the page, so they only apply once a note
  // is open. Theme does not: it dresses the whole window.
  const hasNote = useStore((s) => s.activePath !== null);

  function chooseTheme(next: Theme) {
    setTheme(next);
    storeTheme(next);
  }

  return (
    <>
      <div className="appearance-group">
        <span className="appearance-label" id="appearance-theme">
          Theme
        </span>
        <div
          role="group"
          aria-labelledby="appearance-theme"
          className="theme-switch"
        >
          {THEME_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              title={option.label}
              aria-label={option.label}
              aria-pressed={theme === option.value}
              onClick={() => chooseTheme(option.value)}
            >
              {option.icon}
            </button>
          ))}
        </div>
      </div>

      <div className="appearance-group" data-disabled={!hasNote}>
        <span className="appearance-label" id="appearance-tint">
          Page tint
        </span>
        <div
          role="group"
          aria-labelledby="appearance-tint"
          className="tint-row"
        >
          {TINTS.map((spec) => (
            <button
              key={spec.id}
              type="button"
              title={spec.label}
              aria-label={spec.label}
              aria-pressed={tint === spec.id}
              disabled={!hasNote}
              onClick={() => setTint(spec.id)}
              className="tint-chip"
              style={
                {
                  "--chip-light": spec.light,
                  "--chip-dark": spec.dark,
                } as CSSProperties
              }
            />
          ))}
        </div>
      </div>

      <div className="appearance-group" data-disabled={!hasNote}>
        <div className="appearance-head">
          <label className="appearance-label" htmlFor="appearance-width">
            Page width
          </label>
          <span className="appearance-value">{contentWidth}</span>
        </div>
        <input
          id="appearance-width"
          type="range"
          className="width-input"
          min={CONTENT.min}
          max={CONTENT.max}
          step={10}
          value={contentWidth}
          disabled={!hasNote}
          onChange={(event) =>
            setContentWidth(Number(event.currentTarget.value))
          }
        />
      </div>

    </>
  );
}

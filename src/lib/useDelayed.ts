import { useEffect, useState } from "react";

/** How long a wait lasts before a spinner may show, so a quick one never flashes. */
export const SPINNER_DELAY_MS = 200;

/**
 * True only once `active` has held for `ms`. False the moment it ends; the
 * timer is cleared when it ends and when the component unmounts.
 */
export function useDelayed(active: boolean, ms: number = SPINNER_DELAY_MS): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) {
      setShown(false);
      return;
    }
    const timer = window.setTimeout(() => setShown(true), ms);
    return () => window.clearTimeout(timer);
  }, [active, ms]);
  return active && shown;
}

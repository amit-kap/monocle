import type { ReactNode } from "react";
import { useDelayed } from "../lib/useDelayed";
import { LoaderIcon } from "./icons";

/** The busy mark: a quiet, neutral ring. Brass is for state, never for this. */
export function Spinner({ className = "size-4" }: { className?: string }) {
  return <LoaderIcon className={`spinner ${className}`} />;
}

/**
 * A live region for one wait. The region is always in the page, so a screen
 * reader hears the label when it appears; the spinner and label show only
 * once `active` has lasted 200 ms. `idle` is what shows otherwise.
 */
export function BusyStatus({
  active,
  label,
  className,
  iconClassName,
  idle,
}: {
  active: boolean;
  label: string;
  className?: string;
  iconClassName?: string;
  idle?: ReactNode;
}) {
  const shown = useDelayed(active);
  return (
    <span role="status" data-busy={shown || undefined} className={className}>
      {shown ? (
        <>
          <Spinner className={iconClassName} />
          <span className="sr-only">{label}</span>
        </>
      ) : (
        idle
      )}
    </span>
  );
}

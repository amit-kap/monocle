import { useRef } from "react";
import { X } from "lucide-react";
import { DISMISS, answerModal, useModalPrompt } from "../store/useModalPrompt";
import { useModalFocus } from "../lib/modalFocus";

function XIcon() {
  return <X size={16} aria-hidden />;
}

/**
 * Renders whichever modal was asked for, so every modal in the app shares one
 * shell: the ✕ (like Esc and the backdrop) dismisses without an answer, actions
 * name their outcome, and focus lands on the primary action — or on the ✕ when
 * the only action is destructive, so Enter never deletes by accident.
 */
export function ModalHost() {
  const pending = useModalPrompt((s) => s.pending);
  const primaryRef = useRef<HTMLButtonElement>(null);
  const dismissRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useModalFocus(
    pending !== null,
    dialogRef,
    () => answerModal(DISMISS),
    pending,
    () => {
      if (!pending) return null;
      const hasPrimary = pending.actions.some((action) => action.tone === "primary");
      return hasPrimary ? primaryRef.current : dismissRef.current;
    },
  );

  if (!pending) return null;

  const dismissLabel = pending.dismissLabel ?? "Close";

  return (
    <div className="modal-backdrop" onMouseDown={() => answerModal(DISMISS)}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        className="modal-card"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button
          ref={dismissRef}
          type="button"
          className="modal-close"
          aria-label={dismissLabel}
          title={dismissLabel}
          onClick={() => answerModal(DISMISS)}
        >
          <XIcon />
        </button>
        <h2 id="modal-title" className="modal-title">
          {pending.title}
        </h2>
        <p className="modal-body">{pending.body}</p>
        <div className="modal-actions">
          {pending.actions.map((action) => (
            <button
              key={action.value}
              ref={action.tone === "primary" ? primaryRef : undefined}
              type="button"
              className={`modal-btn${
                action.tone === "primary"
                  ? " is-primary"
                  : action.tone === "danger"
                    ? " is-danger"
                    : ""
              }`}
              onClick={() => answerModal(action.value)}
            >
              {action.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

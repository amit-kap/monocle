// Fields that apply what is typed only when they lose focus, so a window that
// goes would drop it. Each is marked `data-apply`: "text" changes the note and
// goes before it is saved, "name" renames and goes after. Blurring the field
// applies it through its own handler, and only the focused one can be pending.

export type FieldKind = "text" | "name";

function pendingField(kind: FieldKind): HTMLInputElement | null {
  if (typeof document === "undefined") return null;
  const el = document.activeElement;
  if (!(el instanceof HTMLInputElement) || el.dataset.apply !== kind) return null;
  return el.value === el.defaultValue ? null : el;
}

export function hasPendingField(): boolean {
  return pendingField("text") !== null || pendingField("name") !== null;
}

export function applyPendingField(kind: FieldKind): void {
  pendingField(kind)?.blur();
}

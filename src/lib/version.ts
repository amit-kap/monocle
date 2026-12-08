/** "0.8.0" -> "0.8": the app shows MAJOR.MINOR only. */
export function shortVersion(version: string): string {
  return version.split(".").slice(0, 2).join(".");
}

/** "Monocle 0.8 (build 312)"; the build part is left out when there is no number. */
export function versionLabel(version: string, build: string): string {
  const base = `Monocle ${shortVersion(version)}`;
  return /^\d+$/.test(build) ? `${base} (build ${build})` : base;
}

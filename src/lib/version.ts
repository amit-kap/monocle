/** "Monocle 1.2.1 (build 310)"; the build part is left out when there is no number. */
export function versionLabel(version: string, build: string): string {
  const base = `Monocle ${version}`;
  return /^\d+$/.test(build) ? `${base} (build ${build})` : base;
}

// What the status bar's git warning says. Git's own messages are long and
// technical; each case here is one plain sentence that also says how to fix
// it, since the warning is a tooltip with nothing to click.

/** The error Rust gives a note in a repository on a Mac without git. */
export const GIT_MISSING = "git-missing";

export type GitAction = "commit" | "push" | "discard";

/** "GitHub" for `github.com`, the host itself for others, or "The remote". */
export function remoteName(host: string | null | undefined): string {
  if (!host) return "The remote";
  const known: Record<string, string> = {
    "github.com": "GitHub",
    "gitlab.com": "GitLab",
    "bitbucket.org": "Bitbucket",
    "codeberg.org": "Codeberg",
  };
  return known[host] ?? host;
}

export const MISSING_SENTENCE =
  "Git isn't installed. Install Apple's developer tools to commit and push.";

/** The sentence for a failed git action. */
export function gitWarning(
  action: GitAction,
  error: unknown,
  host?: string | null,
): string {
  const text = String(error);
  const remote = remoteName(host);
  if (text.includes(GIT_MISSING)) return MISSING_SENTENCE;
  if (/Please tell me who you are|Author identity unknown|empty ident name|unable to auto-detect email/i.test(text)) {
    return "Git needs your name and email to commit. Set them once in Terminal.";
  }
  if (/\[rejected\]|fetch first|non-fast-forward|Updates were rejected/i.test(text)) {
    return `${remote} has newer commits. Pull them in Terminal, then push.`;
  }
  if (/could not read Username|terminal prompts disabled|Authentication failed|Permission denied|Could not read from remote|Repository not found|Host key verification failed|returned error: 40[13]/i.test(text)) {
    return `${remote} didn't accept the push. Push once from Terminal to save your login.`;
  }
  if (/Could not resolve host|Network is unreachable|Connection refused|timed out|took too long/i.test(text)) {
    return `Can't reach ${remote === "The remote" ? "the remote" : remote}. Push again when you're online.`;
  }
  const first = firstLine(text);
  return `Git couldn't ${action}${first ? `: ${first}` : "."}`;
}

/** Git's first line that says something, without `fatal:` or `error:`. */
function firstLine(text: string): string {
  const line = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l && !/^hint:/i.test(l));
  if (!line) return "";
  const clean = line.replace(/^(fatal|error):\s*/i, "");
  return clean.endsWith(".") ? clean : `${clean}.`;
}

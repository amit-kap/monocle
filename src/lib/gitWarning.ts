// What the status bar's git warning says. Git's own messages are long and
// technical; each case here is one plain sentence that also says how to fix
// it, since the warning is a tooltip with nothing to click.

/** The error Rust gives a note in a repository on a Mac without git. */
export const GIT_MISSING = "git-missing";

export type GitAction = "commit" | "push" | "pull" | "discard" | "status";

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
  if (
    action === "commit" &&
    /Please tell me who you are|Author identity unknown|empty ident name|unable to auto-detect email/i.test(text)
  ) {
    return "Git needs your name and email to commit. Set them once in Terminal.";
  }
  if (
    action === "commit" &&
    /nothing to commit|no changes added to commit|nothing added to commit/i.test(text)
  ) {
    return "Nothing has changed since the last commit.";
  }
  if (action === "pull") {
    if (/would be overwritten|You have unstaged changes|commit or stash|Please commit your changes/i.test(text)) {
      return "Commit or discard your changes first, then pull.";
    }
    if (/CONFLICT|could not apply|Not possible to fast-forward|diverging/i.test(text)) {
      return `Your commits and ${remote}'s change the same lines. Pull in Terminal to combine them.`;
    }
    if (/no tracking information/i.test(text)) {
      return `This branch isn't on ${remote === "The remote" ? "the remote" : remote} yet. Push it first.`;
    }
  }
  if (action === "push" && /\[rejected\]|fetch first|non-fast-forward|Updates were rejected/i.test(text)) {
    return `${remote} has newer commits. Pull them first, then push.`;
  }
  // Login and network wording belongs to the commands that talk to a remote:
  // a commit refused on a locked index file is not a login problem.
  if (
    (action === "push" || action === "pull") &&
    /could not read Username|terminal prompts disabled|Authentication failed|Permission denied|Could not read from remote|Repository not found|Host key verification failed|returned error: 40[13]/i.test(text)
  ) {
    return action === "pull"
      ? `${remote} didn't let Monocle pull. Pull once from Terminal to save your login.`
      : `${remote} didn't accept the push. Push once from Terminal to save your login.`;
  }
  if (
    (action === "push" || action === "pull") &&
    /Could not resolve host|Network is unreachable|Connection refused|timed out|took too long/i.test(text)
  ) {
    const verb = action === "pull" ? "Pull" : "Push";
    return `Can't reach ${remote === "The remote" ? "the remote" : remote}. ${verb} again when you're online.`;
  }
  const first = firstLine(text);
  const verb = action === "status" ? "check changes" : action;
  return `Git couldn't ${verb}${first ? `: ${first}` : "."}`;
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

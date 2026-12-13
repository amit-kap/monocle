import { describe, expect, it } from "vitest";
import { GIT_MISSING, MISSING_SENTENCE, gitWarning, remoteName } from "./gitWarning";

// Real git messages, captured with LC_ALL=C and no terminal (2026-12-13).
const IDENTITY = `Author identity unknown

*** Please tell me who you are.

Run

  git config --global user.email "you@example.com"`;
const REJECTED = `To ../remote.git
 ! [rejected]        main -> main (fetch first)
error: failed to push some refs to '../remote.git'
hint: Updates were rejected because the remote contains work that you do not`;
const OFFLINE = "fatal: unable to access 'https://nonexistent.invalid/x.git/': Could not resolve host: nonexistent.invalid";
const HTTPS_LOGIN = "fatal: could not read Username for 'https://github.com': terminal prompts disabled";
const SSH_LOGIN = `git@github.com: Permission denied (publickey).
fatal: Could not read from remote repository.`;
const FORBIDDEN = "fatal: unable to access 'https://github.com/me/x.git/': The requested URL returned error: 403";

describe("the git warning", () => {
  it("says git is missing", () => {
    expect(gitWarning("push", GIT_MISSING, "github.com")).toBe(MISSING_SENTENCE);
  });

  it("asks for a name and email", () => {
    expect(gitWarning("commit", IDENTITY)).toBe(
      "Git needs your name and email to commit. Set them once in Terminal.",
    );
  });

  it("names the remote that has newer commits", () => {
    expect(gitWarning("push", REJECTED, "github.com")).toBe(
      "GitHub has newer commits. Pull them in Terminal, then push.",
    );
  });

  it("says when the remote can't be reached", () => {
    expect(gitWarning("push", OFFLINE, "github.com")).toBe(
      "Can't reach GitHub. Push again when you're online.",
    );
    expect(gitWarning("push", "Push took too long and was stopped", null)).toBe(
      "Can't reach the remote. Push again when you're online.",
    );
  });

  it("says when the login is missing, over https or ssh", () => {
    const sentence = "GitHub didn't accept the push. Push once from Terminal to save your login.";
    expect(gitWarning("push", HTTPS_LOGIN, "github.com")).toBe(sentence);
    expect(gitWarning("push", SSH_LOGIN, "github.com")).toBe(sentence);
    expect(gitWarning("push", FORBIDDEN, "github.com")).toBe(sentence);
  });

  it("falls back to git's first line, cleaned", () => {
    expect(gitWarning("commit", "fatal: pathspec 'x' did not match any files\nhint: more")).toBe(
      "Git couldn't commit: pathspec 'x' did not match any files.",
    );
    expect(gitWarning("discard", "")).toBe("Git couldn't discard.");
  });

  it("names known hosts and keeps others as they are", () => {
    expect(remoteName("gitlab.com")).toBe("GitLab");
    expect(remoteName("git.example.org")).toBe("git.example.org");
    expect(remoteName(null)).toBe("The remote");
  });
});

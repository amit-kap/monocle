import { describe, expect, it, vi } from "vitest";
import { useStore } from "../store/useStore";
import { followWikiLink } from "./wikiOpen";

describe("followWikiLink", () => {
  it("opens by the store's open, then goes to the heading if it is there", async () => {
    const openNote = vi.fn(async (path: string) => {
      useStore.setState({ activePath: path, liveText: "# One\n\n## **Two** words\n" });
    });
    const goToHeading = vi.fn();
    useStore.setState({ activePath: "/p/a.md", openNote, goToHeading });
    await followWikiLink("/p/b.md", "two WORDS", false);
    expect(openNote).toHaveBeenCalledWith("/p/b.md");
    expect(goToHeading).toHaveBeenCalledWith(2, 1);
    // The open note is only scrolled, and an unknown heading does nothing.
    openNote.mockClear();
    goToHeading.mockClear();
    await followWikiLink("/p/b.md", "Three", false);
    expect(openNote).not.toHaveBeenCalled();
    expect(goToHeading).not.toHaveBeenCalled();
  });

  it("does not scroll when the open was refused", async () => {
    const goToHeading = vi.fn();
    useStore.setState({ activePath: "/p/a.md", openNote: vi.fn(async () => {}), goToHeading, liveText: "# h" });
    await followWikiLink("/p/b.md", "h", false);
    expect(goToHeading).not.toHaveBeenCalled();
  });
});

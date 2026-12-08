import { describe, expect, it } from "vitest";
import { shortVersion, versionLabel } from "./version";

describe("version", () => {
  it("keeps MAJOR.MINOR", () => {
    expect(shortVersion("0.8.0")).toBe("0.8");
    expect(shortVersion("1.12.3")).toBe("1.12");
  });
  it("adds the build number", () => {
    expect(versionLabel("0.8.0", "312")).toBe("Monocle 0.8 (build 312)");
  });
  it("leaves the build out when it is unknown", () => {
    expect(versionLabel("0.8.0", "")).toBe("Monocle 0.8");
  });
});

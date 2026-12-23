import { describe, expect, it } from "vitest";
import { versionLabel } from "./version";

describe("version", () => {
  it("keeps the full version", () => {
    expect(versionLabel("1.2.0", "266")).toBe("Monocle 1.2.0 (build 266)");
    expect(versionLabel("1.12.3", "")).toBe("Monocle 1.12.3");
  });
  it("adds the build number", () => {
    expect(versionLabel("0.8.0", "312")).toBe("Monocle 0.8.0 (build 312)");
  });
  it("leaves the build out when it is unknown", () => {
    expect(versionLabel("0.8.0", "")).toBe("Monocle 0.8.0");
  });
});

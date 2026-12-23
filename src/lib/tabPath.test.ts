import { describe, expect, it } from "vitest";
import { fitTabPath } from "./tabPath";

describe("fitTabPath", () => {
  it("shows the whole path when it fits", () => {
    expect(fitTabPath([50, 40, 30], 10, 120)).toEqual({ count: 3, cut: false });
  });
  it("cuts whole folders from the far end, with a mark", () => {
    expect(fitTabPath([50, 40, 30], 10, 119)).toEqual({ count: 2, cut: true });
    expect(fitTabPath([50, 40, 30], 10, 79)).toEqual({ count: 1, cut: true });
  });
  it("gives a long parent all the room", () => {
    expect(fitTabPath([50, 40, 90], 10, 80)).toEqual({ count: 1, cut: false });
    expect(fitTabPath([90], 10, 80)).toEqual({ count: 1, cut: false });
  });
});

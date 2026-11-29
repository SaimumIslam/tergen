import { describe, expect, it } from "vitest";
import { tabWindow } from "./overflow";

const tabs = (...widths: number[]) => widths.map((width, i) => ({ id: `t${i}`, width }));

// Five 100px tabs, gap 0, stack buttons 20px: 3 tabs + one button fit in 320,
// 3 tabs + two buttons don't (340), 2 tabs + two buttons do (240).
const five = tabs(100, 100, 100, 100, 100);

describe("tabWindow", () => {
  it("shows everything when it fits", () => {
    expect(tabWindow(tabs(100, 100), "t0", 0, 320, 0, 20)).toEqual({ start: 0, end: 1 });
  });

  it("fills the strip from the left, stacking the tail", () => {
    expect(tabWindow(five, "t0", 0, 320, 0, 20)).toEqual({ start: 0, end: 2 });
  });

  it("slides right when a tab from the right stack is picked", () => {
    expect(tabWindow(five, "t4", 0, 320, 0, 20)).toEqual({ start: 2, end: 4 });
  });

  it("slides left when a tab from the left stack is picked", () => {
    expect(tabWindow(five, "t0", 2, 320, 0, 20)).toEqual({ start: 0, end: 2 });
  });

  it("stays put when the active tab is already visible", () => {
    expect(tabWindow(five, "t2", 1, 250, 0, 20)).toEqual({ start: 1, end: 2 });
    expect(tabWindow(five, "t3", 2, 320, 0, 20)).toEqual({ start: 2, end: 4 });
  });

  it("refills from the stacks as tabs close", () => {
    // Was showing t2..t4 of five; two of them closed.
    expect(tabWindow(tabs(100, 100, 100), "t2", 2, 320, 0, 20)).toEqual({ start: 0, end: 2 });
  });

  it("keeps an oversized active tab visible", () => {
    expect(tabWindow(tabs(100, 500, 100), "t1", 0, 300, 0, 20)).toEqual({ start: 1, end: 1 });
  });
});

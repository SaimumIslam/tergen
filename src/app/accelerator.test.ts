import { describe, expect, it } from "vitest";
import { toAccelerator } from "./accelerator";

describe("menu accelerators", () => {
  it("converts chords to Tauri accelerators", () => {
    expect(toAccelerator("cmd+shift+p")).toBe("Cmd+Shift+P");
    expect(toAccelerator("cmd+,")).toBe("Cmd+,");
    expect(toAccelerator("cmd+=")).toBe("Cmd+=");
    expect(toAccelerator("cmd+\\")).toBe("Cmd+\\");
    expect(toAccelerator("cmd+alt+up")).toBe("Cmd+Alt+ArrowUp");
    expect(toAccelerator("ctrl+tab")).toBe("Ctrl+Tab");
  });
  it("rejects unknown modifiers", () => {
    expect(toAccelerator("hyper+k")).toBeUndefined();
  });
});

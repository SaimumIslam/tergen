import { describe, expect, it } from "vitest";
import { defaultKeybindings } from "./defaults";
import { isTerminalSafe, Keymap } from "./keybindings";
import { CommandRegistry } from "./registry";

describe("terminal rule", () => {
  it("only lets Cmd chords through on mac", () => {
    expect(isTerminalSafe("cmd+p", "mac")).toBe(true);
    expect(isTerminalSafe("ctrl+p", "mac")).toBe(false);
  });
  it("only lets Ctrl+Shift chords through elsewhere", () => {
    expect(isTerminalSafe("ctrl+shift+p", "linux")).toBe(true);
    expect(isTerminalSafe("ctrl+p", "linux")).toBe(false);
    expect(isTerminalSafe("ctrl+r", "windows")).toBe(false);
    expect(isTerminalSafe("ctrl+,", "linux")).toBe(true);
  });
});

describe("Keymap defaults", () => {
  for (const platform of ["mac", "linux", "windows"] as const) {
    it(`every global default is terminal-safe on ${platform}`, () => {
      const km = new Keymap(platform, defaultKeybindings(platform));
      expect(km.problems).toEqual([]);
      for (const e of defaultKeybindings(platform).filter((b) => !b.when)) {
        expect(isTerminalSafe(km.chordFor(e.command) ?? "", platform), e.command).toBe(true);
      }
    });
  }

  for (const platform of ["mac", "linux", "windows"] as const) {
    it(`terminal-scoped defaults never take plain keys on ${platform}`, () => {
      for (const e of defaultKeybindings(platform).filter((b) => b.when === "terminal")) {
        expect(isTerminalSafe(e.key, platform), e.command).toBe(true);
      }
    });
  }

  it("global shortcuts work inside the terminal", () => {
    const km = new Keymap("linux", defaultKeybindings("linux"));
    expect(km.resolve("ctrl+shift+p", "terminal")).toEqual(["quickOpen.show"]);
  });

  it("plain ctrl keys go to the terminal", () => {
    const km = new Keymap("linux", defaultKeybindings("linux"));
    // ctrl+s is save in the editor but must reach the terminal (XOFF, agent keys).
    expect(km.resolve("ctrl+s", "editor")).toEqual(["editor.save"]);
    expect(km.resolve("ctrl+s", "terminal")).toEqual([]);
  });

  it("scoped single keys only apply in their area", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"));
    expect(km.resolve("x", "diff")).toEqual(["git.discardHunk"]);
    expect(km.resolve("x", "editor")).toEqual([]);
    expect(km.resolve("x", "terminal")).toEqual([]);
  });

  it("same chord resolves by scope", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"));
    expect(km.resolve("cmd+enter", "editor")).toEqual(["agent.sendSelection"]);
    expect(km.resolve("cmd+enter", "changes")).toEqual(["git.commitStaged"]);
  });
});

describe("user keybindings", () => {
  it("user binding wins and the conflict is reported", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"), [
      { key: "r", command: "git.discardHunk", when: "diff" },
      { key: "cmd+p", command: "custom.thing" },
    ]);
    expect(km.resolve("r", "diff")).toEqual(["git.discardHunk"]);
    expect(km.resolve("cmd+p", null)).toEqual(["custom.thing"]);
    expect(km.problems).toHaveLength(1);
    expect(km.problems[0]?.message).toContain("quickOpen.show");
  });

  it("removes a default with -command", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"), [
      { key: "x", command: "-git.discardHunk", when: "diff" },
    ]);
    expect(km.resolve("x", "diff")).toEqual([]);
    expect(km.problems).toEqual([]);
  });

  it("reports invalid entries and keeps going", () => {
    const km = new Keymap(
      "mac",
      [],
      [
        { key: "ctrl+foo+x", command: "a" },
        { command: "b" },
        { key: "k", command: "c", when: "nowhere" },
        { key: "cmd+k", command: "d" },
      ],
    );
    expect(km.problems).toHaveLength(3);
    expect(km.resolve("cmd+k", null)).toEqual(["d"]);
  });

  it("rejects a non-array file", () => {
    const km = new Keymap("mac", [], { key: "x" });
    expect(km.problems[0]?.message).toContain("array");
  });
});

describe("CommandRegistry", () => {
  it("registers, runs, and unregisters", () => {
    const reg = new CommandRegistry();
    let ran = 0;
    const dispose = reg.register({ id: "a", title: "A", run: () => void ran++ });
    expect(reg.execute("a")).toBe(true);
    expect(ran).toBe(1);
    dispose();
    expect(reg.execute("a")).toBe(false);
  });

  it("skips disabled commands", () => {
    const reg = new CommandRegistry();
    reg.register({ id: "a", title: "A", enabled: () => false, run: () => {} });
    expect(reg.execute("a")).toBe(false);
    expect(reg.list()).toEqual([]);
  });

  it("rejects duplicate ids", () => {
    const reg = new CommandRegistry();
    reg.register({ id: "a", title: "A", run: () => {} });
    expect(() => reg.register({ id: "a", title: "A", run: () => {} })).toThrow();
  });
});

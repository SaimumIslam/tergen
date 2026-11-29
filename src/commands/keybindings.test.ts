import { describe, expect, it } from "vitest";
import { NATIVE_KEYS, toAccelerator } from "../app/accelerator";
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

describe("OS and editor keys", () => {
  const SCOPES = [null, "editor", "terminal", "explorer", "changes", "diff"] as const;
  // The explorer tree has no text of its own: there ⌘C/⌘X/⌘V copy, cut and
  // paste files (and those commands are off while a rename box is open).
  const TEXT_SCOPES = SCOPES.filter((s) => s !== "explorer");

  // Copy, paste, cut, select all, undo/redo come from the native Edit menu (mac)
  // or the focused control; no default may swallow them.
  it("leaves the edit keys to the OS on mac", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"));
    for (const chord of ["cmd+c", "cmd+v", "cmd+x", "cmd+a", "cmd+z", "cmd+shift+z"]) {
      for (const scope of TEXT_SCOPES)
        expect(km.resolve(chord, scope), `${chord} in ${scope}`).toEqual([]);
    }
  });

  it("uses the edit keys for files in the explorer", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"));
    expect(km.resolve("cmd+c", "explorer")).toEqual(["explorer.copy"]);
    expect(km.resolve("cmd+x", "explorer")).toEqual(["explorer.cut"]);
    expect(km.resolve("cmd+v", "explorer")).toEqual(["explorer.paste"]);
    expect(km.resolve("cmd+d", "explorer")).toEqual(["explorer.duplicate"]);
  });

  it("leaves macOS app keys alone", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"));
    for (const chord of ["cmd+q", "cmd+h", "cmd+alt+h", "cmd+m", "cmd+`", "cmd+tab"]) {
      for (const scope of SCOPES)
        expect(km.resolve(chord, scope), `${chord} in ${scope}`).toEqual([]);
    }
  });

  for (const platform of ["linux", "windows"] as const) {
    it(`leaves the edit keys to the OS on ${platform}`, () => {
      const km = new Keymap(platform, defaultKeybindings(platform));
      for (const chord of ["ctrl+c", "ctrl+v", "ctrl+x", "ctrl+a", "ctrl+z", "ctrl+y"]) {
        for (const scope of TEXT_SCOPES)
          expect(km.resolve(chord, scope), `${chord} in ${scope}`).toEqual([]);
      }
      // The terminal copies/pastes with Ctrl+Shift so Ctrl+C still interrupts.
      expect(km.resolve("ctrl+shift+c", "terminal")).toEqual(["terminal.copy"]);
      expect(km.resolve("ctrl+shift+v", "terminal")).toEqual(["terminal.paste"]);
    });
  }

  // CodeMirror's own keys (Selection menu) must reach the editor.
  it("doesn't shadow the editor's selection keys on mac", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"));
    const cm = [
      "cmd+i",
      "ctrl+l",
      "cmd+d",
      "cmd+shift+l",
      "cmd+shift+k",
      "cmd+/",
      "cmd+]",
      "cmd+[",
      "alt+up",
      "alt+down",
      "shift+alt+up",
      "shift+alt+down",
      "cmd+alt+up",
      "cmd+alt+down",
    ];
    for (const chord of cm) expect(km.resolve(chord, "editor"), chord).toEqual([]);
  });

  it("zoom works from anywhere", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"));
    for (const scope of SCOPES) {
      expect(km.resolve("cmd+=", scope)).toEqual(["view.zoomIn"]);
      expect(km.resolve("cmd+-", scope)).toEqual(["view.zoomOut"]);
      expect(km.resolve("cmd+0", scope)).toEqual(["view.zoomReset"]);
    }
  });

  it("every native menu shortcut is bound and converts to an accelerator", () => {
    const km = new Keymap("mac", defaultKeybindings("mac"));
    for (const id of NATIVE_KEYS) {
      const chord = km.chordFor(id);
      expect(chord, id).toBeTruthy();
      expect(toAccelerator(chord ?? ""), id).toBeTruthy();
    }
  });

  it("no two defaults share a chord in the same scope", () => {
    for (const platform of ["mac", "linux", "windows"] as const) {
      const seen = new Map<string, string>();
      for (const b of defaultKeybindings(platform)) {
        // Welcome-screen shortcuts deliberately reuse the focus keys (enabled only without a project).
        if (b.command.startsWith("project.openRecent")) continue;
        const k = `${b.when ?? "*"} ${b.key}`;
        const prev = seen.get(k);
        if (prev && prev !== b.command)
          throw new Error(`${platform}: ${k} → ${prev} and ${b.command}`);
        seen.set(k, b.command);
      }
    }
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

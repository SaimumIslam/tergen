/** The whole assist bundle goes into an editor that is already open. */
import { Compartment, EditorState } from "@codemirror/state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../../settings/types";

vi.mock("../tabs", () => ({ tabs: () => [], openFile: async () => {}, onSaved: () => () => {} }));
vi.mock("../../layout/Confirm", () => ({ ask: async () => null }));
vi.mock("../../layout/Menu", () => ({ showMenu: () => {}, showMenuAt: () => {} }));
vi.mock("../../app/state", () => ({ showToast: () => {}, setEditorVisible: () => {} }));

const { assistsFor } = await import("./index");
const { conflictsOf } = await import("./mergeConflict");

describe("assistsFor", () => {
  afterEach(() => vi.restoreAllMocks());

  it("can be added to, replaced in and removed from an open editor", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const ext = await assistsFor({
      tabId: "t1",
      source: "project",
      path: "src/a.ts",
      langId: "typescript",
      langName: "TypeScript",
      readOnly: false,
      settings: DEFAULT_SETTINGS,
    });
    expect(warn).not.toHaveBeenCalled(); // every assist loaded

    const slot = new Compartment();
    const doc = "a\n<<<<<<< HEAD\nb\n=======\nc\n>>>>>>> x\n";
    let state = EditorState.create({ doc, extensions: slot.of([]) });
    // Fields read from `tr.startState` don't exist yet in this transaction.
    state = state.update({ effects: slot.reconfigure(ext) }).state;
    expect(conflictsOf(state)).toHaveLength(1);
    state = state.update({ changes: { from: 0, insert: "x" } }).state;
    state = state.update({ effects: slot.reconfigure([]) }).state;
    state = state.update({ effects: slot.reconfigure(ext) }).state;
    expect(conflictsOf(state)).toHaveLength(1);
  });
});

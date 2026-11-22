import { keymap } from "../app/commands";
import { platform } from "../app/state";
import { formatChord } from "../commands/keys";

const key = (command: string) => formatChord(keymap().chordFor(command) ?? "", platform);

export function TerminalPane() {
  return (
    <section class="pane terminal-pane" aria-label="Terminal">
      <div class="pane-tabs">
        <span class="pane-tabs-empty">No sessions</span>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus target for the terminal area; hosts xterm.js from Phase 1 */}
      <div class="pane-body empty" data-scope="terminal" tabIndex={0}>
        <p>Start a terminal session to run an agent or a command.</p>
        <p class="hint">
          New session <kbd>{key("session.new")}</kbd>
        </p>
      </div>
    </section>
  );
}

export function EditorPane() {
  return (
    <section class="pane editor-pane" aria-label="Editor">
      <div class="pane-tabs">
        <span class="pane-tabs-empty">No open files</span>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus target for the editor area; hosts CodeMirror from Phase 2 */}
      <div class="pane-body empty" data-scope="editor" tabIndex={0}>
        <p>Open a file to view or edit it.</p>
        <p class="hint">
          Search files <kbd>{key("quickOpen.show")}</kbd>
        </p>
      </div>
    </section>
  );
}

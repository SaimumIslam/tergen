import { Match, Show, Switch } from "solid-js";
import { UsageItem } from "../agents/UsageItem";
import { keybindingProblems, registry } from "../app/commands";
import { activeTab, cursorInfo } from "../editor/tabs";
import { gitState } from "../git/store";
import { project } from "../project/store";
import { snapshot } from "../settings/store";

const EOL_LABEL = { lf: "LF", crlf: "CRLF", mixed: "Mixed EOL", none: "LF" } as const;

function GitStatusItem() {
  const open = () => registry.execute("git.openChanges");
  return (
    <Switch>
      <Match
        when={(() => {
          const s = gitState();
          return s?.state === "repo" ? s.status.branch : undefined;
        })()}
      >
        {(b) => (
          <button
            type="button"
            class="status-item"
            title={b().upstream ? `Tracking ${b().upstream}` : "No upstream branch"}
            onClick={open}
          >
            <span class="glyph-branch" aria-hidden="true" />
            {b().head ?? (b().oid ? `detached at ${b().oid}` : "detached")}
            <Show when={b().ahead > 0}>
              <span class="muted"> ↑{b().ahead}</span>
            </Show>
            <Show when={b().behind > 0}>
              <span class="muted"> ↓{b().behind}</span>
            </Show>
          </button>
        )}
      </Match>
      <Match when={gitState()?.state === "missing"}>
        <button type="button" class="status-item warn" onClick={open}>
          ● git missing
        </button>
      </Match>
    </Switch>
  );
}

export function StatusBar(props: { version: string }) {
  const err = () => snapshot().error;
  const warnings = () => snapshot().warnings;
  const textTab = () => {
    const t = activeTab();
    return t?.kind === "text" ? t : undefined;
  };
  return (
    <footer class="statusbar">
      <div class="status-left">
        <span class="status-item muted" title={project()?.root}>
          {project()?.name ?? "No project"}
        </span>
        <Show when={project()}>
          <GitStatusItem />
          <UsageItem />
        </Show>
      </div>
      <div class="status-right">
        <Show when={textTab()}>
          {(t) => (
            <>
              <Show when={cursorInfo()}>
                {(c) => (
                  <button
                    type="button"
                    class="status-item"
                    title="Go to line"
                    onClick={() => registry.execute("editor.goToLine")}
                  >
                    Ln {c().line}, Col {c().col}
                    <Show when={c().cursors > 1}>
                      <span class="muted"> · {c().cursors} cursors</span>
                    </Show>
                    <Show when={c().cursors === 1 && c().selected > 0}>
                      <span class="muted"> · {c().selected} selected</span>
                    </Show>
                  </button>
                )}
              </Show>
              <span class="status-item muted">
                {t().indent.tabs ? "Tabs" : `Spaces: ${t().indent.size}`}
              </span>
              <span class="status-item muted">
                {t().encoding} · {EOL_LABEL[t().lineEnding]}
              </span>
              <span class="status-item muted">{t().language ?? "Plain Text"}</span>
            </>
          )}
        </Show>
        <Show when={err()}>
          {(e) => (
            <button
              type="button"
              class="status-item warn"
              title={`${e().message}. Using the last valid settings.`}
              onClick={() => registry.execute("settings.open")}
            >
              settings.json not applied · line {e().line}
            </button>
          )}
        </Show>
        <Show when={!err() && warnings().length > 0}>
          <button
            type="button"
            class="status-item warn"
            title={warnings().join("\n")}
            onClick={() => registry.execute("settings.open")}
          >
            {warnings().length} settings warning{warnings().length > 1 ? "s" : ""}
          </button>
        </Show>
        <Show when={keybindingProblems().length > 0}>
          <button
            type="button"
            class="status-item warn"
            title={keybindingProblems().join("\n")}
            onClick={() => registry.execute("keybindings.open")}
          >
            {keybindingProblems().length} keybinding{" "}
            {keybindingProblems().length === 1 ? "issue" : "issues"}
          </button>
        </Show>
        <span class="status-item muted">tergen {props.version}</span>
      </div>
    </footer>
  );
}

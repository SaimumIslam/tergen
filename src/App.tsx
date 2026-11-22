import { createEffect, createResource, onCleanup, onMount, Show } from "solid-js";
import { keymap, registerBuiltinCommands, registry } from "./app/commands";
import {
  paletteOpen,
  setSidebarVisible,
  setTerminalRatio,
  sidebarVisible,
  terminalRatio,
  terminalVisible,
} from "./app/state";
import { installKeyDispatcher } from "./commands/dispatcher";
import { ipc } from "./ipc";
import { Palette } from "./layout/Palette";
import { EditorPane, TerminalPane } from "./layout/Panes";
import { Sidebar } from "./layout/Sidebar";
import { Splitter } from "./layout/Splitter";
import { StatusBar } from "./layout/StatusBar";
import { TitleBar } from "./layout/TitleBar";
import { Toasts } from "./layout/Toasts";
import { settings } from "./settings/store";
import { applyTheme, resolveTheme } from "./theme";

registerBuiltinCommands();

export function App() {
  const [info] = createResource(ipc.appInfo);

  onMount(() => {
    const dispose = installKeyDispatcher(keymap, registry);
    onCleanup(dispose);
  });

  // Settings → theme, fonts, layout defaults. Re-runs on every live reload.
  createEffect(() => {
    const s = settings();
    applyTheme(resolveTheme(s.theme));
    const root = document.documentElement.style;
    root.setProperty("--font-editor", `"${s["editor.fontFamily"]}", "Geist Mono", monospace`);
    root.setProperty("--font-terminal", `"${s["terminal.fontFamily"]}", "Geist Mono", monospace`);
    root.setProperty("--editor-font-size", `${s["editor.fontSize"]}px`);
    root.setProperty("--terminal-font-size", `${s["terminal.fontSize"]}px`);
  });
  createEffect(() => setSidebarVisible(settings()["layout.sidebar"]));
  createEffect(() => setTerminalRatio(settings()["layout.terminalRatio"]));

  return (
    <div class="app">
      <TitleBar />
      <div class="workspace">
        <Show when={sidebarVisible()}>
          <Sidebar />
        </Show>
        <main class="main">
          <Show when={terminalVisible()}>
            <div class="main-slot" style={{ "flex-basis": `${terminalRatio() * 100}%` }}>
              <TerminalPane />
            </div>
            <Splitter ratio={terminalRatio()} onChange={setTerminalRatio} />
          </Show>
          <div class="main-slot grow">
            <EditorPane />
          </div>
        </main>
      </div>
      <Show when={settings()["layout.statusBar"]}>
        <StatusBar version={info()?.version ?? ""} />
      </Show>
      <Show when={paletteOpen()}>
        <Palette />
      </Show>
      <Toasts />
    </div>
  );
}

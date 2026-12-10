import { createEffect, createResource, lazy, onCleanup, onMount, Show } from "solid-js";
import { keymap, registerBuiltinCommands, registry, restoreZoom } from "./app/commands";
import { installAppMenu } from "./app/menu";
import {
  editorVisible,
  paletteOpen,
  setSidebarVisible,
  setTerminalRatio,
  sidebarVisible,
  terminalRatio,
  terminalVisible,
} from "./app/state";
import { installKeyDispatcher } from "./commands/dispatcher";
import { EditorPane } from "./editor/EditorPane";
import { FileHistory } from "./git/FileHistory";
import { localHistoryPath } from "./git/localHistoryOpen";
import { inTauri, ipc } from "./ipc";
import { AskDialog } from "./layout/Confirm";
import { MenuHost } from "./layout/Menu";
import { Palette } from "./layout/Palette";
import { ActivityBar, Sidebar } from "./layout/Sidebar";
import { Splitter } from "./layout/Splitter";
import { StatusBar } from "./layout/StatusBar";
import { TitleBar } from "./layout/TitleBar";
import { Toasts } from "./layout/Toasts";
import { installCloseGuard, openLaunchProject, openProject, project } from "./project/store";
import { Welcome } from "./project/Welcome";
import { SettingsScreen } from "./settings/SettingsScreen";
import { settingsScreen } from "./settings/screen";
import { settings } from "./settings/store";
import { ConfirmClose } from "./terminal/ConfirmClose";
import { DragHint } from "./terminal/DragHint";
import { installTerminalFileDrop } from "./terminal/drop";
import { HunkNote } from "./terminal/HunkNote";
import { TerminalPane } from "./terminal/TerminalPane";
import { applyTheme } from "./theme";
import { activeTheme } from "./theme/active";
import { startUpdateChecks } from "./updates/store";
import { WorktreeDialog } from "./worktree/WorktreeDialog";

registerBuiltinCommands();
restoreZoom();
installAppMenu();

/** Dropping a folder on the welcome screen opens it (design 1a). */
async function installFolderDrop(): Promise<() => void> {
  if (!inTauri) return () => {};
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  return getCurrentWebview().onDragDropEvent((e) => {
    if (e.payload.type !== "drop" || project()) return;
    const [path] = e.payload.paths;
    if (path) void openProject(path);
  });
}

function Workspace() {
  const position = () => settings()["layout.terminalPosition"];
  return (
    <div class="workspace">
      <ActivityBar />
      <Show when={sidebarVisible()}>
        <Sidebar />
      </Show>
      <main class={`main terminal-${position()}`}>
        {/* Hidden, never unmounted: sessions keep running and keep scrollback. */}
        <div
          class="main-slot"
          classList={{ grow: !editorVisible() }}
          style={{
            "flex-basis": editorVisible() ? `${terminalRatio() * 100}%` : undefined,
            display: terminalVisible() ? "flex" : "none",
          }}
        >
          <TerminalPane />
        </div>
        <Show when={terminalVisible() && editorVisible()}>
          {/* Row/column-reverse puts the terminal on the right or at the bottom. */}
          <Splitter
            ratio={terminalRatio()}
            onChange={setTerminalRatio}
            orientation={position() === "bottom" ? "horizontal" : "vertical"}
            side={position() === "left" ? "start" : "end"}
          />
        </Show>
        <div class="main-slot grow" style={{ display: editorVisible() ? undefined : "none" }}>
          <EditorPane />
        </div>
      </main>
    </div>
  );
}

/** Local History dialog (feature 11): its own chunk, loaded when first opened. */
const LocalHistory = lazy(() => import("./git/LocalHistory"));
export function App() {
  const [info] = createResource(ipc.appInfo);

  onMount(() => {
    const dispose = installKeyDispatcher(keymap, registry);
    onCleanup(dispose);
    const disposers: (() => void)[] = [];
    void installFolderDrop().then((fn) => disposers.push(fn));
    void installCloseGuard().then((fn) => disposers.push(fn));
    void installTerminalFileDrop().then((fn) => disposers.push(fn));
    onCleanup(() => {
      for (const fn of disposers) fn();
    });
    void openLaunchProject();
    startUpdateChecks();
  });

  // Settings → theme, fonts, layout defaults. Re-runs on every live reload.
  createEffect(() => applyTheme(activeTheme()));
  createEffect(() => {
    const s = settings();
    const root = document.documentElement.style;
    root.setProperty("--font-editor", `"${s["editor.fontFamily"]}", "Geist Mono", monospace`);
    root.setProperty("--font-terminal", `"${s["terminal.fontFamily"]}", "Geist Mono", monospace`);
    root.setProperty("--editor-font-size", `${s["editor.fontSize"]}px`);
    root.setProperty("--editor-line-height", String(s["editor.lineHeight"]));
    root.setProperty("--terminal-font-size", `${s["terminal.fontSize"]}px`);
  });
  createEffect(() => setSidebarVisible(settings()["layout.sidebar"]));
  createEffect(() => setTerminalRatio(settings()["layout.terminalRatio"]));

  return (
    <div class="app">
      <TitleBar />
      <Show when={project()} fallback={<Welcome />}>
        <Workspace />
      </Show>
      <Show when={settings()["layout.statusBar"]}>
        <StatusBar version={info()?.version ?? ""} />
      </Show>
      <Show when={paletteOpen()}>
        <Palette />
      </Show>
      <Show when={settingsScreen()}>
        <SettingsScreen />
      </Show>
      <ConfirmClose />
      <HunkNote />
      <DragHint />
      <WorktreeDialog />
      <FileHistory />
      <Show when={localHistoryPath()}>{(p) => <LocalHistory path={p()} />}</Show>
      <AskDialog />
      <MenuHost />
      <Toasts />
    </div>
  );
}

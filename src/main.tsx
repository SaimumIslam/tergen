import "@fontsource/geist/400.css";
import "@fontsource/geist/500.css";
import "@fontsource/geist/600.css";
import "@fontsource/geist-mono/400.css";
import "@fontsource/geist-mono/500.css";
import "./styles/app.css";

import { render } from "solid-js/web";
import { App } from "./App";
import { initKeybindings } from "./commands/userKeys";
import { ipc } from "./ipc";
import { initSettings } from "./settings/store";
import { applyTheme, resolveTheme } from "./theme";

// Forward uncaught frontend errors to the backend log.
window.addEventListener(
  "error",
  (e) => void ipc.log("error", `${e.message} at ${e.filename}:${e.lineno}`),
);
window.addEventListener(
  "unhandledrejection",
  (e) => void ipc.log("error", `unhandled rejection: ${String(e.reason)}`),
);

// Paint the default theme immediately so there is no flash before settings load.
applyTheme(resolveTheme("minimal-dark"));

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

Promise.all([
  initSettings().catch((e) => void ipc.log("error", `settings failed to load: ${String(e)}`)),
  initKeybindings().catch((e) => void ipc.log("error", `keybindings failed to load: ${String(e)}`)),
]).finally(() => {
  render(() => <App />, root);
  // Report first paint for the cold-start measurement. rAF is paused while
  // the window is hidden (e.g. headless CI), so fall back to a timer there.
  if (document.visibilityState === "visible") {
    requestAnimationFrame(() => requestAnimationFrame(() => void ipc.appReady()));
  } else {
    setTimeout(() => void ipc.appReady(), 0);
  }
});

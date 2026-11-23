/**
 * Update notifier (plan.md Phase 10): a quiet check at startup and every few
 * hours, a title-bar pill when a release is out, download in the background,
 * restart when the user says so.
 */
import { createSignal } from "solid-js";
import { showToast } from "../app/state";
import { errorMessage, inTauri, ipc, type UpdateInfo } from "../ipc";
import { closeProject } from "../project/store";
import { settings } from "../settings/store";

export type UpdatePhase = "available" | "downloading" | "ready" | "installing";

const [info, setInfo] = createSignal<UpdateInfo | null>(null);
const [phase, setPhase] = createSignal<UpdatePhase>("available");
const [popoverOpen, setPopoverOpen] = createSignal(false);
const [dismissed, setDismissed] = createSignal<string | null>(readDismissed());

export { info as updateInfo, phase as updatePhase, popoverOpen, setPopoverOpen };

const DISMISS_KEY = "tergen.update.dismissed";
const FIRST_CHECK_MS = 8_000;
const EVERY_MS = 6 * 60 * 60 * 1000;

function readDismissed(): string | null {
  try {
    return localStorage.getItem(DISMISS_KEY);
  } catch {
    return null;
  }
}

/** The pill shows for a newer version the user hasn't put off with Later. */
export const showUpdatePill = (): boolean => {
  const v = info()?.available;
  return !!v && (dismissed() !== v || phase() !== "available");
};

function accept(u: UpdateInfo) {
  setInfo(u);
  if (u.available && phase() !== "downloading" && phase() !== "installing")
    setPhase(u.downloaded ? "ready" : "available");
}

/** Background check; failures stay silent (offline, rate limits). */
async function quietCheck() {
  if (!settings()["update.check"] || phase() === "installing") return;
  try {
    const u = await ipc.updateCheck();
    if (u.supported) accept(u);
  } catch (e) {
    console.warn("update check failed", e);
  }
}

/** Help: Check for Updates — always answers. */
export async function checkNow(): Promise<void> {
  try {
    const u = await ipc.updateCheck();
    if (!u.supported) {
      showToast(`tergen ${u.current}. This build doesn't update itself.`, "info");
      return;
    }
    accept(u);
    if (!u.available) showToast(`tergen ${u.current} is up to date.`, "info");
    else {
      setDismissed(null);
      setPopoverOpen(true);
    }
  } catch (e) {
    showToast(errorMessage(e), "error", 8000);
  }
}

export function later(): void {
  const v = info()?.available;
  setPopoverOpen(false);
  if (!v || phase() !== "available") return; // a download keeps the pill
  setDismissed(v);
  try {
    localStorage.setItem(DISMISS_KEY, v);
  } catch {
    // Remembered for this run only.
  }
}

export async function download(): Promise<void> {
  if (phase() !== "available") return;
  setPhase("downloading");
  try {
    await ipc.updateDownload();
    setPhase("ready");
    showToast("Update downloaded. Restart when you're ready.", "info");
  } catch (e) {
    setPhase("available");
    showToast(errorMessage(e), "error", 8000);
  }
}

/** Restart stops terminals: ask about unsaved files and busy sessions first. */
export async function restart(): Promise<void> {
  if (phase() !== "ready") return;
  setPopoverOpen(false);
  if (!(await closeProject())) return;
  setPhase("installing");
  try {
    await ipc.updateInstall();
  } catch (e) {
    setPhase("ready");
    showToast(errorMessage(e), "error", 8000);
  }
}

/** Start the startup + periodic checks (release builds report `supported`). */
export function startUpdateChecks(): void {
  if (!inTauri) return;
  setTimeout(quietCheck, FIRST_CHECK_MS);
  setInterval(quietCheck, EVERY_MS);
}

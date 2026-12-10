/* tergen marketing site: agent accent, downloads, demo diff, theme picker, install tabs, shortcuts. */
"use strict";

// Copied from the app's built-in themes (src/theme/themes/*.json).
const THEMES = {
  "Minimal Dark": { window: "#0b0c0e", chrome: "#0f1012", panel: "#131417", active: "#1a1c21", border: "#1d1f24", border2: "#2c3038", text: "#d7d9de", muted: "#9a9fa9", subtle: "#6b707a", amber: "#e8b04a", blue: "#8ab4f8", green: "#8fd18f", red: "#f08a8a", btn: "#e6e8ec", btnfg: "#0b0c0e", add: "rgba(110, 190, 120, 0.10)", del: "rgba(240, 138, 138, 0.10)", ln: "#454950", kw: "#c49cf2", str: "#a6d189", num: "#f2b482", fn: "#8ab4f8", type: "#7fd4c8" },
  "Light": { window: "#ffffff", chrome: "#f6f7f9", panel: "#ffffff", active: "#e6e9ee", border: "#e4e6ea", border2: "#c6cad2", text: "#24292f", muted: "#57606a", subtle: "#6e7781", amber: "#b7791f", blue: "#2563eb", green: "#1a7f37", red: "#cf222e", btn: "#0b0c0e", btnfg: "#ffffff", add: "rgba(26, 127, 55, 0.14)", del: "rgba(207, 34, 46, 0.12)", ln: "#a0a7b1", kw: "#8250df", str: "#0a3069", num: "#953800", fn: "#0550ae", type: "#1b7c83" },
  "Tokyo Night": { window: "#1a1b26", chrome: "#16161e", panel: "#1f2335", active: "#292e42", border: "#232433", border2: "#3b4261", text: "#c0caf5", muted: "#a9b1d6", subtle: "#737aa2", amber: "#e0af68", blue: "#7aa2f7", green: "#9ece6a", red: "#f7768e", btn: "#7aa2f7", btnfg: "#1a1b26", add: "rgba(158, 206, 106, 0.1)", del: "rgba(247, 118, 142, 0.1)", ln: "#565f89", kw: "#bb9af7", str: "#9ece6a", num: "#ff9e64", fn: "#7aa2f7", type: "#2ac3de" },
  "Catppuccin Mocha": { window: "#1e1e2e", chrome: "#181825", panel: "#24243a", active: "#313244", border: "#2a2b3c", border2: "#45475a", text: "#cdd6f4", muted: "#bac2de", subtle: "#9399b2", amber: "#f9e2af", blue: "#89b4fa", green: "#a6e3a1", red: "#f38ba8", btn: "#cba6f7", btnfg: "#1e1e2e", add: "rgba(166, 227, 161, 0.1)", del: "rgba(243, 139, 168, 0.1)", ln: "#6c7086", kw: "#cba6f7", str: "#a6e3a1", num: "#fab387", fn: "#89b4fa", type: "#f9e2af" },
  "Catppuccin Latte": { window: "#eff1f5", chrome: "#e6e9ef", panel: "#f5f6f9", active: "#dce0e8", border: "#dce0e8", border2: "#bcc0cc", text: "#4c4f69", muted: "#5c5f77", subtle: "#6c6f85", amber: "#df8e1d", blue: "#1e66f5", green: "#40a02b", red: "#d20f39", btn: "#8839ef", btnfg: "#eff1f5", add: "rgba(64, 160, 43, 0.14)", del: "rgba(210, 15, 57, 0.12)", ln: "#9ca0b0", kw: "#8839ef", str: "#40a02b", num: "#fe640b", fn: "#1e66f5", type: "#df8e1d" },
  "Gruvbox Dark": { window: "#282828", chrome: "#1d2021", panel: "#2e2e2e", active: "#3c3836", border: "#32302f", border2: "#504945", text: "#ebdbb2", muted: "#d5c4a1", subtle: "#a89984", amber: "#fabd2f", blue: "#83a598", green: "#b8bb26", red: "#fb4934", btn: "#ebdbb2", btnfg: "#282828", add: "rgba(184, 187, 38, 0.1)", del: "rgba(251, 73, 52, 0.1)", ln: "#7c6f64", kw: "#fb4934", str: "#b8bb26", num: "#d3869b", fn: "#fabd2f", type: "#8ec07c" },
  "Nord": { window: "#2e3440", chrome: "#2a2f3a", panel: "#343b49", active: "#3b4252", border: "#3b4252", border2: "#4c566a", text: "#d8dee9", muted: "#c0c8d6", subtle: "#8d96a8", amber: "#ebcb8b", blue: "#88c0d0", green: "#a3be8c", red: "#bf616a", btn: "#88c0d0", btnfg: "#2e3440", add: "rgba(163, 190, 140, 0.1)", del: "rgba(191, 97, 106, 0.1)", ln: "#616e88", kw: "#81a1c1", str: "#a3be8c", num: "#b48ead", fn: "#88c0d0", type: "#8fbcbb" },
};

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ---------- Demo: hunk review ---------- */

const FILE = "src/routes/user.ts";

// Each line: [marker, line number, code]. Marker is " ", "+" or "-".
const HUNKS = [
  {
    range: "1-4",
    lines: [
      [" ", 1, 'import { Router } from "express";'],
      ["-", 2, 'import { db } from "../db";'],
      ["+", 2, 'import { db, type User } from "../db";'],
      ["+", 3, 'import { z } from "zod";'],
    ],
  },
  {
    range: "20-28",
    lines: [
      [" ", 20, 'users.get("/:id", async (req, res) => {'],
      ["-", 21, "  const user = await db.users.find(req.params.id);"],
      ["+", 21, "  const id = Number(req.params.id);"],
      ["+", 22, "  if (!Number.isInteger(id)) {"],
      ["+", 23, '    return res.status(400).json({ error: "invalid_id" });'],
      ["+", 24, "  }"],
      ["+", 25, "  const user = await db.users.findById(id);"],
      [" ", 26, "  if (!user) return res.status(404).end();"],
      [" ", 27, "  res.json(toPublic(user));"],
      [" ", 28, "});"],
    ],
  },
  {
    range: "31-37",
    lines: [
      ["+", 31, "const PatchUser = z.object({"],
      ["+", 32, "  name: z.string().min(1).optional(),"],
      ["+", 33, "  email: z.string().email().optional(),"],
      ["+", 34, "});"],
      [" ", 35, 'users.patch("/:id", async (req, res) => {'],
      ["-", 36, "  const body = req.body;"],
      ["+", 36, "  const body = PatchUser.parse(req.body);"],
      [" ", 37, "  res.json(await db.users.update(req.params.id, body));"],
    ],
  },
];

const OTHER_FILES = [
  { name: "users.ts", stat: "+3 −3" },
  { name: "package.json", stat: "+2 −1" },
];

const TOKEN =
  /("[^"]*")|\b(import|from|const|await|async|if|return|type)\b|\b(\d+)\b|\b([A-Z]\w*)\b|\b([a-zA-Z_]\w*)(?=\()/g;
const TOKEN_CLASS = ["str", "kw", "num", "ty", "fn"];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function highlight(code) {
  const out = el("span");
  let last = 0;
  for (const match of code.matchAll(TOKEN)) {
    const group = match.slice(1).findIndex((g) => g !== undefined);
    out.append(code.slice(last, match.index), el("span", TOKEN_CLASS[group], match[0]));
    last = match.index + match[0].length;
  }
  out.append(code.slice(last));
  return out;
}

function initDemo() {
  const demo = $("#demo");
  const list = $("#hunks");
  const input = $("#term-input");
  const toast = $("#toast");
  const state = HUNKS.map(() => "unstaged");
  const discards = [];
  let selected = 0;
  let toastTimer;

  function say(message) {
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
  }

  function act(action, index = selected) {
    selected = index;
    const hunk = HUNKS[index];
    if (action === "stage") {
      if (state[index] === "discarded") return say("Discarded. Press u to undo.");
      state[index] = state[index] === "staged" ? "unstaged" : "staged";
      say(state[index] === "staged" ? "Hunk staged" : "Hunk unstaged");
    } else if (action === "discard") {
      if (state[index] !== "unstaged") return say("Only unstaged hunks can be discarded.");
      state[index] = "discarded";
      discards.push(index);
      say("Hunk discarded. Press u to undo.");
    } else if (action === "undo") {
      const restored = discards.pop();
      if (restored === undefined) return say("Nothing to undo.");
      state[restored] = "unstaged";
      selected = restored;
      say("Discard undone");
    } else if (action === "ask") {
      input.textContent = `${FILE}:${hunk.range} `;
      say(`Sent to ${$('[data-f="session"]', demo).textContent}. Enter is left to you.`);
    }
    render();
  }

  function button(label, key, action, index, className) {
    const node = el("button", className, label);
    node.type = "button";
    node.append(el("kbd", "", key));
    node.addEventListener("click", () => {
      act(action, index);
      demo.focus({ preventScroll: true });
    });
    return node;
  }

  function renderHunk(hunk, index) {
    const status = state[index];
    const box = el("div", `hunk ${status}${index === selected ? " sel" : ""}`);
    const head = el("div", "hunk-head");
    const label = el("span", "", `Lines ${hunk.range.replace("-", "–")} `);
    if (status !== "unstaged") label.append(el("b", "state", `· ${status}`));
    head.append(label);
    if (status === "discarded") {
      head.append(button("Undo", "u", "undo", index));
    } else {
      head.append(button("Ask agent", "a", "ask", index));
      if (status === "unstaged") head.append(button("Discard", "x", "discard", index));
      head.append(button(status === "staged" ? "Unstage" : "Stage", "s", "stage", index, "primary"));
    }
    const code = el("div", "code");
    for (const [mark, number, text] of hunk.lines) {
      const kind = mark === "+" ? " add" : mark === "-" ? " del" : "";
      const line = el("div", `ln${kind}`);
      const body = highlight(text);
      body.prepend(`${mark} `);
      line.append(el("i", "", String(number)), body);
      code.append(line);
    }
    box.append(head, code);
    box.addEventListener("click", (event) => {
      if (event.target.closest("button") || selected === index) return;
      selected = index;
      render();
    });
    return box;
  }

  function fileRow(name, stat, on) {
    const row = el("li", on ? "on" : "");
    row.append(el("span", "", name), el("span", "", stat));
    return row;
  }

  function render() {
    const top = list.scrollTop;
    list.replaceChildren(...HUNKS.map(renderHunk));
    list.scrollTop = top;
    $("#hunk-pos").textContent = `Hunk ${selected + 1} of ${HUNKS.length}`;

    const open = state.filter((s) => s === "unstaged").length;
    const staged = state.filter((s) => s === "staged").length;
    const unstagedRows = OTHER_FILES.map((f) => fileRow(f.name, f.stat));
    if (open) unstagedRows.unshift(fileRow("user.ts", `${open} hunk${open > 1 ? "s" : ""}`, true));
    $("#list-unstaged").replaceChildren(...unstagedRows);
    $("#list-staged").replaceChildren(
      ...(staged ? [fileRow("user.ts", `${staged} hunk${staged > 1 ? "s" : ""}`)] : []),
    );
    $("#n-unstaged").textContent = unstagedRows.length;
    $("#n-staged").textContent = staged ? 1 : 0;
  }

  function move(step) {
    selected = Math.min(HUNKS.length - 1, Math.max(0, selected + step));
    render();
    // Scroll the diff only, never the page.
    list.scrollTo({ top: list.children[selected].offsetTop - 10, behavior: "smooth" });
  }

  const KEYS = {
    j: () => move(1),
    k: () => move(-1),
    s: () => act("stage"),
    x: () => act("discard"),
    u: () => act("undo"),
    a: () => act("ask"),
  };

  demo.addEventListener("keydown", (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const run = KEYS[event.key];
    if (!run) return;
    event.preventDefault();
    run();
    demo.focus({ preventScroll: true });
  });

  render();
}

/* ---------- Demo: theme picker ---------- */

function initThemes() {
  const select = $("#theme");
  const demo = $("#demo");
  for (const name of Object.keys(THEMES)) select.append(new Option(name, name));
  select.addEventListener("change", () => {
    for (const [key, value] of Object.entries(THEMES[select.value])) {
      demo.style.setProperty(`--d-${key}`, value);
    }
  });
}

/* ---------- Agent picker: recolors the page with the agent's accent ---------- */

// usage: tergen reads context and cost only for Claude Code and Codex.
const AGENTS = {
  claude: { accent: "#d97757", session: "Claude – Backend", cmd: "claude", usage: true },
  codex: { accent: "#19c37d", session: "Codex – Backend", cmd: "codex", usage: true },
  gemini: { accent: "#4587f5", session: "Gemini – Backend", cmd: "gemini", usage: false },
  opencode: { accent: "#9b8cff", session: "OpenCode – Backend", cmd: "opencode", usage: false },
};

function initAgents() {
  const chips = $$(".chip[data-agent]");
  const order = chips.map((chip) => chip.dataset.agent);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  let index = 0;
  let timer;

  const select = (id) => {
    const agent = AGENTS[id];
    index = order.indexOf(id);
    document.documentElement.style.setProperty("--ac", agent.accent);
    for (const chip of chips) chip.setAttribute("aria-pressed", String(chip.dataset.agent === id));
    for (const node of $$('[data-f="session"]')) node.textContent = agent.session;
    for (const node of $$('[data-f="cmd"]')) node.textContent = agent.cmd;
    $("[data-usage]").hidden = !agent.usage;
  };

  for (const chip of chips) {
    chip.addEventListener("click", () => {
      clearInterval(timer);
      select(chip.dataset.agent);
    });
  }
  // Cycle until the visitor picks one, or interacts with the demo.
  if (!reduced) {
    timer = setInterval(() => {
      if (!document.hidden) select(order[(index + 1) % order.length]);
    }, 3200);
    $("#demo").addEventListener("focusin", () => clearInterval(timer), { once: true });
  }
}

/* ---------- Install tabs and copy ---------- */

function initTabs() {
  for (const group of $$("[data-tabs]")) {
    const tabs = $$('[role="tab"]', group);
    const show = (active) => {
      for (const tab of tabs) {
        const on = tab === active;
        tab.setAttribute("aria-selected", String(on));
        tab.tabIndex = on ? 0 : -1;
        document.getElementById(tab.getAttribute("aria-controls")).hidden = !on;
      }
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener("click", () => show(tab));
      tab.addEventListener("keydown", (event) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (!step) return;
        const next = tabs[(index + step + tabs.length) % tabs.length];
        show(next);
        next.focus();
      });
    });
    show(tabs[0]);
  }
}

function initCopy() {
  for (const button of $$(".copy")) {
    let timer;
    button.addEventListener("click", async () => {
      const code = $("code", button.closest(".panel"));
      try {
        await navigator.clipboard.writeText(code.textContent);
        button.textContent = "Copied";
      } catch {
        // Clipboard unavailable: select the text so it can be copied by hand.
        getSelection().selectAllChildren(code);
        button.textContent = "Selected";
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        button.textContent = "Copy";
      }, 1500);
    });
  }
}

/* ---------- Shortcut platform switch ---------- */

function initShortcuts() {
  const keys = $("#keys");
  const buttons = $$("button[data-os]");
  const pick = (os) => {
    keys.dataset.os = os;
    for (const b of buttons) b.setAttribute("aria-pressed", String(b.dataset.os === os));
  };
  for (const b of buttons) b.addEventListener("click", () => pick(b.dataset.os));
  pick(/Mac|iPhone|iPad/.test(navigator.userAgent) ? "mac" : "other");
}

/* ---------- Downloads ---------- */

// Drafts never appear here; /releases/latest would also skip pre-releases.
const RELEASE_API = "https://api.github.com/repos/SaimumIslam/tergen/releases?per_page=10";

// File names produced by the release workflow.
const ASSETS = {
  "mac-arm": /_aarch64\.dmg$/,
  "mac-intel": /_x64\.dmg$/,
  "win-exe": /_x64-setup\.exe$/,
  "win-msi": /_x64.*\.msi$/,
  "linux-appimage": /_amd64\.AppImage$/,
  "linux-deb": /_amd64\.deb$/,
  "linux-rpm": /\.x86_64\.rpm$/,
};

const SYSTEMS = {
  "mac-arm": { card: "mac", label: "macOS (Apple Silicon)" },
  "mac-intel": { card: "mac", label: "macOS (Intel)" },
  "win-exe": { card: "windows", label: "Windows" },
  "linux-appimage": { card: "linux", label: "Linux" },
};

// Returns a key of SYSTEMS, or null on phones, tablets and unknown systems.
async function detectSystem() {
  const ua = navigator.userAgent;
  // iPadOS reports itself as a Mac, but has a touch screen.
  if (/Android|iPhone|iPad|iPod|CrOS/.test(ua)) return null;
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return null;
  if (/Windows/.test(ua)) return "win-exe";
  if (/Linux|X11/.test(ua)) return "linux-appimage";
  if (!/Macintosh/.test(ua)) return null;
  // Only some browsers report the Mac's processor; assume Apple Silicon.
  try {
    const hints = await navigator.userAgentData?.getHighEntropyValues(["architecture"]);
    if (hints?.architecture === "x86") return "mac-intel";
  } catch {
    // Hint refused: keep the default.
  }
  return "mac-arm";
}

// Resolves to the latest published release, null if there is none yet.
// Throws when GitHub can't be reached or limits the request.
async function latestRelease() {
  const response = await fetch(RELEASE_API, { headers: { Accept: "application/vnd.github+json" } });
  if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
  const releases = await response.json();
  return releases.find((release) => !release.draft && release.assets.length) ?? null;
}

async function initDownloads() {
  const status = $("#dl-status");
  const primary = $("#dl-primary");
  const system = await detectSystem();
  if (system) $(`[data-os-card="${SYSTEMS[system].card}"]`).classList.add("yours");

  let release;
  try {
    release = await latestRelease();
  } catch {
    status.textContent = "Couldn't load the latest version. Pick your file on GitHub Releases.";
    return;
  }

  if (!release) {
    status.textContent = "No release is published yet. You can build tergen from source.";
    primary.textContent = "Build from source";
    primary.href = "#install";
    for (const link of $$("[data-asset]")) link.removeAttribute("href");
    for (const cta of $$("[data-dl-cta]")) {
      cta.textContent = "Build from source";
      cta.href = "#install";
    }
    return;
  }

  const files = {};
  for (const link of $$("[data-asset]")) {
    const key = link.dataset.asset;
    const file = release.assets.find((asset) => ASSETS[key].test(asset.name));
    if (file) {
      files[key] = file.browser_download_url;
      link.href = file.browser_download_url;
      $("small", link).textContent += ` · ${Math.round(file.size / 1048576)} MB`;
    } else {
      link.removeAttribute("href");
    }
  }

  $("#status-version").textContent = release.tag_name;

  if (system && files[system]) {
    const label = `Download for ${SYSTEMS[system].label}`;
    status.textContent = `Latest version: ${release.tag_name}`;
    for (const button of [primary, ...$$("[data-dl-cta]")]) {
      button.textContent = label;
      button.href = files[system];
    }
  } else {
    status.textContent = `Latest version: ${release.tag_name}. Choose a file for your computer below.`;
    primary.href = release.html_url;
  }
}

initDownloads();
initAgents();
initDemo();
initThemes();
initTabs();
initCopy();
initShortcuts();

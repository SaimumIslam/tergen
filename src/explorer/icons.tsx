/**
 * File and folder icons: Catppuccin Icons (MIT, see ./catppuccin/LICENSE),
 * outline SVGs in Mocha colors on dark themes and Latte on light ones.
 * Regenerate with `node scripts/gen-file-icons.mjs <checkout>`.
 * The icon data loads on first use (its own chunk).
 */
import { createSignal } from "solid-js";

export interface IconData {
  ext: Record<string, string>;
  names: Record<string, string>;
  folders: Record<string, string>;
  dark: Record<string, string>;
  light: Record<string, string>;
}

const [data, setData] = createSignal<IconData | null>(null);
let loading = false;
function load(): IconData | null {
  if (!data() && !loading) {
    loading = true;
    void import("./catppuccin/icons.json").then((m) => setData(m.default as IconData));
  }
  return data();
}

const [light, setLight] = createSignal(false);
if (typeof document !== "undefined") {
  const root = document.documentElement;
  const sync = () => setLight(root.dataset.themeType === "light");
  sync();
  new MutationObserver(sync).observe(root, { attributeFilter: ["data-theme-type"] });
}

/** Icon name for a file: exact name, then the longest extension ("d.ts" before "ts"). */
export function fileIconName(d: IconData, name: string): string {
  const lower = name.toLowerCase();
  const exact = d.names[lower];
  if (exact) return exact;
  for (let i = lower.indexOf("."); i >= 0; i = lower.indexOf(".", i + 1)) {
    const hit = d.ext[lower.slice(i + 1)];
    if (hit) return hit;
  }
  return "_file";
}

export function folderIconName(d: IconData, name: string, open: boolean): string {
  const base = d.folders[name.toLowerCase()] ?? "_folder";
  const opened = `${base}_open`;
  return open && d.dark[opened] ? opened : base;
}

export function FileIcon(props: { name: string; dir?: boolean; open?: boolean }) {
  const svg = () => {
    const d = load();
    if (!d) return "";
    const key = props.dir
      ? folderIconName(d, props.name, !!props.open)
      : fileIconName(d, props.name);
    const set = light() ? d.light : d.dark;
    return set[key] || set._file || "";
  };
  // SVGs are vendored, generated at build time: safe to inline.
  return <span class="file-icon" aria-hidden="true" innerHTML={svg()} />;
}

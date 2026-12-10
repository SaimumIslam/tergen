/**
 * Feature 16 — ```mermaid blocks in the Markdown viewer. Mermaid is large,
 * so it's imported on the first diagram only (its own chunk). Renders run one
 * at a time; `securityLevel: "strict"` sanitizes the SVG it returns.
 */
type Mermaid = typeof import("mermaid").default;

let loading: Promise<Mermaid> | null = null;
let configured: string | null = null;
let queue: Promise<unknown> = Promise.resolve();
let seq = 0;

/** SVG markup for `code`; throws with Mermaid's message when it can't parse. */
export function renderMermaid(code: string, dark: boolean): Promise<string> {
  const run = async () => {
    loading ??= import("mermaid").then((m) => m.default);
    const mermaid = await loading;
    const theme = dark ? "dark" : "default";
    if (configured !== theme) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        suppressErrorRendering: true,
        theme,
        fontFamily: "var(--font-ui)",
      });
      configured = theme;
    }
    const { svg } = await mermaid.render(`tergen-mermaid-${++seq}`, code);
    return svg;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

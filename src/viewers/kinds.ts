/**
 * Which viewer a file gets besides the plain editor (Phase 11, design
 * "Agent Workspace" editor views). Text viewers sit next to the source and
 * read the editor's live document; images replace the editor.
 */

export type ViewerKind =
  | "markdown"
  | "json"
  | "workflow"
  | "dockerfile"
  | "env"
  | "svg"
  | "csv"
  | "html";

export interface ViewMode {
  id: string;
  label: string;
}

const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

const base = (path: string) => path.split("/").pop() ?? path;
const ext = (path: string) => {
  const name = base(path).toLowerCase();
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1) : "";
};

/** MIME type for a raster image the image viewer shows, else null. */
export function imageType(path: string): string | null {
  return IMAGE_TYPES[ext(path)] ?? null;
}

/** A PDF document, shown by the PDF viewer. */
export function isPdf(path: string): boolean {
  return ext(path) === "pdf";
}

export function isDockerfile(path: string): boolean {
  const name = base(path).toLowerCase();
  return (
    name === "dockerfile" ||
    name === "containerfile" ||
    name.startsWith("dockerfile.") ||
    name.endsWith(".dockerfile")
  );
}

export function isEnvFile(path: string): boolean {
  const name = base(path);
  return name === ".env" || name.startsWith(".env.") || name.endsWith(".env");
}

export function isWorkflow(path: string): boolean {
  return /(^|\/)\.(github|gitea|forgejo)\/workflows\/[^/]+\.ya?ml$/.test(path);
}

export function viewerFor(path: string): ViewerKind | null {
  if (isWorkflow(path)) return "workflow";
  if (isDockerfile(path)) return "dockerfile";
  if (isEnvFile(path)) return "env";
  switch (ext(path)) {
    case "md":
    case "markdown":
      return "markdown";
    case "json":
    case "jsonc":
      return "json";
    case "svg":
      return "svg";
    case "csv":
    case "tsv":
      return "csv";
    case "html":
    case "htm":
      return "html";
    default:
      return null;
  }
}

const MODES: Record<ViewerKind, ViewMode[]> = {
  markdown: [
    { id: "preview", label: "Preview" },
    { id: "split", label: "Split" },
    { id: "source", label: "Source" },
  ],
  json: [
    { id: "tree", label: "Tree" },
    { id: "source", label: "Source" },
  ],
  workflow: [
    { id: "visual", label: "Pipeline" },
    { id: "source", label: "Source" },
  ],
  dockerfile: [
    { id: "visual", label: "Layers" },
    { id: "source", label: "Source" },
  ],
  env: [
    { id: "visual", label: "Variables" },
    { id: "source", label: "Source" },
  ],
  svg: [
    { id: "preview", label: "Preview" },
    { id: "source", label: "Source" },
  ],
  csv: [
    { id: "visual", label: "Table" },
    { id: "source", label: "Source" },
  ],
  html: [
    { id: "preview", label: "Preview" },
    { id: "split", label: "Split" },
    { id: "source", label: "Source" },
  ],
};

export const modesFor = (kind: ViewerKind): ViewMode[] => MODES[kind];

/** The mode a tab opens in: the first one (the visual view). */
export const defaultMode = (kind: ViewerKind): string => MODES[kind][0]?.id ?? "source";

/** The editor (source) is on screen in this mode. */
export const showsSource = (mode: string): boolean => mode === "source" || mode === "split";

/** The viewer is on screen in this mode. */
export const showsViewer = (mode: string): boolean => mode !== "source";

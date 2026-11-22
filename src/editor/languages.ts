/**
 * Bundled languages (features.md §9): highlighting, indentation, brackets.
 * Each grammar is a separate chunk, loaded the first time a file needs it.
 */
import type { Extension } from "@codemirror/state";

export interface LanguageInfo {
  id: string;
  /** Shown in the status bar. */
  name: string;
  load: () => Promise<Extension>;
}

const legacy = async (
  mode: () => Promise<import("@codemirror/language").StreamParser<unknown>>,
): Promise<Extension> => {
  const { StreamLanguage } = await import("@codemirror/language");
  return StreamLanguage.define(await mode());
};

const LANGS: Record<string, LanguageInfo> = {
  html: {
    id: "html",
    name: "HTML",
    load: async () => (await import("@codemirror/lang-html")).html(),
  },
  css: { id: "css", name: "CSS", load: async () => (await import("@codemirror/lang-css")).css() },
  javascript: {
    id: "javascript",
    name: "JavaScript",
    load: async () => (await import("@codemirror/lang-javascript")).javascript(),
  },
  jsx: {
    id: "jsx",
    name: "JavaScript JSX",
    load: async () => (await import("@codemirror/lang-javascript")).javascript({ jsx: true }),
  },
  typescript: {
    id: "typescript",
    name: "TypeScript",
    load: async () =>
      (await import("@codemirror/lang-javascript")).javascript({ typescript: true }),
  },
  tsx: {
    id: "tsx",
    name: "TypeScript JSX",
    load: async () =>
      (await import("@codemirror/lang-javascript")).javascript({ typescript: true, jsx: true }),
  },
  json: {
    id: "json",
    name: "JSON",
    load: async () => (await import("@codemirror/lang-json")).json(),
  },
  markdown: {
    id: "markdown",
    name: "Markdown",
    load: async () => (await import("@codemirror/lang-markdown")).markdown(),
  },
  yaml: {
    id: "yaml",
    name: "YAML",
    load: async () => (await import("@codemirror/lang-yaml")).yaml(),
  },
  toml: {
    id: "toml",
    name: "TOML",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/toml")).toml),
  },
  kotlin: {
    id: "kotlin",
    name: "Kotlin",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).kotlin),
  },
  swift: {
    id: "swift",
    name: "Swift",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/swift")).swift),
  },
  c: { id: "c", name: "C", load: async () => (await import("@codemirror/lang-cpp")).cpp() },
  cpp: { id: "cpp", name: "C++", load: async () => (await import("@codemirror/lang-cpp")).cpp() },
  rust: {
    id: "rust",
    name: "Rust",
    load: async () => (await import("@codemirror/lang-rust")).rust(),
  },
  go: { id: "go", name: "Go", load: async () => (await import("@codemirror/lang-go")).go() },
  python: {
    id: "python",
    name: "Python",
    load: async () => (await import("@codemirror/lang-python")).python(),
  },
  shell: {
    id: "shell",
    name: "Shell",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  },
};

const BY_EXT: Record<string, string> = {
  html: "html",
  htm: "html",
  css: "css",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "jsx",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "tsx",
  json: "json",
  jsonc: "json",
  json5: "json",
  md: "markdown",
  markdown: "markdown",
  mdx: "markdown",
  yml: "yaml",
  yaml: "yaml",
  toml: "toml",
  kt: "kotlin",
  kts: "kotlin",
  swift: "swift",
  c: "c",
  h: "c",
  cc: "cpp",
  cpp: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  hh: "cpp",
  hxx: "cpp",
  rs: "rust",
  go: "go",
  py: "python",
  pyi: "python",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  fish: "shell",
};

const BY_NAME: Record<string, string> = {
  ".bashrc": "shell",
  ".zshrc": "shell",
  ".profile": "shell",
  ".bash_profile": "shell",
  ".zprofile": "shell",
  ".envrc": "shell",
  "cargo.lock": "toml",
  pipfile: "toml",
  "tsconfig.json": "json",
  ".babelrc": "json",
  ".prettierrc": "json",
};

/** Language for a path, by file name, then extension, then shebang. */
export function languageFor(path: string, firstLine = ""): LanguageInfo | null {
  const name = (path.split("/").pop() ?? path).toLowerCase();
  const byName = BY_NAME[name];
  if (byName) return LANGS[byName] ?? null;
  const dot = name.lastIndexOf(".");
  if (dot > 0) {
    const id = BY_EXT[name.slice(dot + 1)];
    if (id) return LANGS[id] ?? null;
  }
  const shebang = /^#!.*\b(?:env\s+)?(bash|sh|zsh|python3?|node)\b/.exec(firstLine);
  if (shebang) {
    const prog = shebang[1] ?? "";
    if (prog.startsWith("python")) return LANGS.python ?? null;
    if (prog === "node") return LANGS.javascript ?? null;
    return LANGS.shell ?? null;
  }
  return null;
}

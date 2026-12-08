/**
 * Backend calls for the editor assists (docs/editor-plan.md). Kept out of
 * the main IPC module so they load with the assists, not at startup.
 */
import { call, inTauri } from "./index";

export interface TodoItem {
  path: string;
  line: number;
  col: number;
  tag: string;
  text: string;
}

export interface TodoScan {
  items: TodoItem[];
  truncated: boolean;
  cancelled: boolean;
}

export interface BlameCommit {
  hash: string;
  author: string;
  authorMail: string;
  /** Unix seconds. */
  at: number;
  summary: string;
  mine: boolean;
  uncommitted: boolean;
}

export interface Blame {
  commits: BlameCommit[];
  /** `lines[i]` is the index in `commits` of line `i + 1`. */
  lines: number[];
}

export interface LintDiagnostic {
  line: number;
  col: number;
  endLine: number;
  endCol: number;
  severity: "error" | "warning" | "info";
  message: string;
  code: string | null;
}

export interface LintResult {
  tool: string;
  diagnostics: LintDiagnostic[];
}

export type FormatResult =
  | { kind: "formatted"; tool: string; text: string }
  | { kind: "missing"; hint: string };

export interface ImportRequest {
  specifier: string;
  kind: "named" | "default" | "namespace" | "sideEffect";
  names: string[];
}

export interface ImportCost {
  specifier: string;
  size: { size: number; gzip: number } | null;
  error: string | null;
}

export interface Misspelling {
  word: string;
  suggestions: string[];
}

export interface LspRange {
  line: number;
  character: number;
  endLine: number;
  endCharacter: number;
}

export interface LspDiagnostic {
  range: LspRange;
  /** 1 error, 2 warning, 3 info, 4 hint. */
  severity: number;
  message: string;
  source: string | null;
  code: string | null;
}

export interface LspLocation {
  /** Absolute path. */
  path: string;
  range: LspRange;
}

export interface LspCompletionItem {
  label: string;
  kind: number | null;
  detail: string | null;
  insert: string;
  range: LspRange | null;
  sort: string | null;
}

export interface LspServerInfo {
  group: string;
  command: string;
  root: string;
  openFiles: number;
}

export const assistsIpc = {
  todoScan: (paths?: string[]): Promise<TodoScan> => call("todo_scan", { paths: paths ?? null }),
  gitBlame: (path: string): Promise<Blame> => call("git_blame", { path }),
  gitIndexText: (path: string): Promise<string | null> => call("git_index_text", { path }),
  lintFile: (path: string): Promise<LintResult | null> => call("lint_file", { path }),
  formatText: (path: string, lang: string, langName: string, text: string): Promise<FormatResult> =>
    call("format_text", { path, lang, langName, text }),
  importCost: (path: string, requests: ImportRequest[]): Promise<ImportCost[] | null> =>
    call("import_cost", { path, requests }),
  spellCheck: (words: string[]): Promise<Misspelling[]> => call("spell_check", { words }),
  spellAddWord: (word: string, project: boolean): Promise<void> =>
    call("spell_add_word", { word, project }),

  lspOpen: (path: string, lang: string, text: string): Promise<boolean> =>
    call("lsp_open", { path, lang, text }),
  lspChange: (path: string, lang: string, text: string): Promise<boolean> =>
    call("lsp_change", { path, lang, text }),
  lspSaved: (path: string, lang: string): Promise<void> => call("lsp_saved", { path, lang }),
  lspClose: (path: string, lang: string): Promise<void> => call("lsp_close", { path, lang }),
  lspCompletion: (
    path: string,
    lang: string,
    line: number,
    character: number,
  ): Promise<LspCompletionItem[]> => call("lsp_completion", { path, lang, line, character }),
  lspHover: (path: string, lang: string, line: number, character: number): Promise<string | null> =>
    call("lsp_hover", { path, lang, line, character }),
  lspDefinition: (
    path: string,
    lang: string,
    line: number,
    character: number,
  ): Promise<LspLocation[]> => call("lsp_definition", { path, lang, line, character }),
  lspReferences: (
    path: string,
    lang: string,
    line: number,
    character: number,
  ): Promise<LspLocation[]> => call("lsp_references", { path, lang, line, character }),
  lspStatus: (): Promise<LspServerInfo[]> => (inTauri ? call("lsp_status") : Promise.resolve([])),
  lspStop: (group?: string): Promise<void> => call("lsp_stop", { group: group ?? null }),
};

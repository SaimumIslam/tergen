/** Parsers for the text viewers; loaded on first use so they stay out of startup. */
import { type CsvTable, parseCsv } from "./csv";
import { type DockerSummary, parseDockerfile } from "./dockerfile";
import { type EnvVar, parseEnv } from "./env";
import { type JsonParse, parseJson } from "./json";
import type { ViewerKind } from "./kinds";
import { type MarkdownDoc, parseMarkdown } from "./markdown";
import { parseWorkflow, type WorkflowParse } from "./workflow";

/** Bigger documents get the source only (parsing on each change would lag). */
const MAX_VIEW_CHARS = 5_000_000;

export type ViewerModel =
  | { kind: "markdown"; text: string; doc: MarkdownDoc }
  | { kind: "json"; text: string; parsed: JsonParse }
  | { kind: "workflow"; text: string; parsed: WorkflowParse }
  | { kind: "dockerfile"; text: string; docker: DockerSummary }
  | { kind: "env"; text: string; vars: EnvVar[] }
  | { kind: "svg"; text: string }
  | { kind: "csv"; text: string; table: CsvTable }
  | { kind: "html"; text: string }
  | { kind: "tooLarge"; text: string };

export function parseFor(kind: ViewerKind, s: string, path = ""): ViewerModel {
  if (s.length > MAX_VIEW_CHARS) return { kind: "tooLarge", text: s };
  switch (kind) {
    case "markdown":
      return { kind, text: s, doc: parseMarkdown(s) };
    case "json":
      return { kind, text: s, parsed: parseJson(s) };
    case "workflow":
      return { kind, text: s, parsed: parseWorkflow(s) };
    case "dockerfile":
      return { kind, text: s, docker: parseDockerfile(s) };
    case "env":
      return { kind, text: s, vars: parseEnv(s) };
    case "svg":
      return { kind, text: s };
    case "csv":
      return { kind, text: s, table: parseCsv(s, path) };
    case "html":
      return { kind, text: s };
  }
}

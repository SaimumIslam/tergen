/**
 * What an assist knows about the file in its editor state. Each tab's
 * state carries one; ViewPlugins read it to know which file they serve.
 */
import { Facet } from "@codemirror/state";
import type { FileSource } from "../../ipc";
import type { Settings } from "../../settings/types";

export interface FileCtx {
  tabId: string;
  source: FileSource;
  /** Project-relative path. */
  path: string;
  /** Language id from languages.ts ("typescript", "rust"…), or null. */
  langId: string | null;
  langName: string | null;
  readOnly: boolean;
  settings: Settings;
}

export const fileCtx = Facet.define<FileCtx, FileCtx | null>({
  combine: (v) => v[0] ?? null,
});

/** JS/TS family, where imports and JSX live. */
export const isScript = (id: string | null): boolean =>
  id === "javascript" || id === "jsx" || id === "typescript" || id === "tsx";

/** Languages whose whole text is prose. */
export const isProse = (id: string | null, path: string): boolean =>
  id === "markdown" || (!id && /\.(txt|text|rst|adoc)$/i.test(path));

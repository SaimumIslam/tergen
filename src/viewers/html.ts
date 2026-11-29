/** HTML preview helpers. */

/** Blocks scripts and all network loads inside the preview frame. */
export const PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";

const META = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;

/**
 * The document the preview frame loads: the file with a CSP <meta> placed
 * where the parser puts it in <head> (after a doctype, so standards mode stays).
 */
export function previewDoc(text: string): string {
  const doctype = /^﻿?\s*<!doctype[^>]*>/i.exec(text);
  if (doctype) return doctype[0] + META + text.slice(doctype[0].length);
  return META + text;
}

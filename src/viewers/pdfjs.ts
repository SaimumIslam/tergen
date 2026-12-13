/**
 * pdf.js setup for the PDF viewer.
 *
 * Uses the *legacy* build: the modern one calls JS APIs (`Map.getOrInsertComputed`,
 * `Math.sumPrecise`, …) that only the newest WebKit has, and tergen runs on the
 * system WebView back to macOS 13. The legacy build polyfills most of them and
 * `pdfPolyfills` the rest.
 */
import "./pdfPolyfills";
import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentLoadingTask,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "./pdfWorker?worker&url";

export type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy,
  PDFPageProxy,
  RenderTask,
} from "pdfjs-dist/legacy/build/pdf.mjs";
export { TextLayer } from "pdfjs-dist/legacy/build/pdf.mjs";

if (!GlobalWorkerOptions.workerSrc) GlobalWorkerOptions.workerSrc = workerUrl;

/** Folder with pdf.js data files, put there by `pdfjsAssets` in vite.config.ts. */
const assetBase = () => new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI).href;

/** Start parsing a PDF. `data` is handed to the worker and unusable afterwards. */
export function openPdf(data: Uint8Array, base = assetBase()): PDFDocumentLoadingTask {
  return getDocument({
    data,
    // Character maps for CJK fonts that aren't embedded.
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    // JPEG 2000 and JBIG2 decoders (scans). The plain JS versions, so the
    // CSP doesn't have to allow WebAssembly.
    wasmUrl: `${base}wasm/`,
    useWasm: false,
  });
}

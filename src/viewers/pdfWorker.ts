/**
 * pdf.js' worker, bundled by Vite (not used as a ready-made file) so it gets
 * the polyfills and the same syntax target as the rest of the app.
 */
import "./pdfPolyfills";
import "pdfjs-dist/legacy/build/pdf.worker.min.mjs";

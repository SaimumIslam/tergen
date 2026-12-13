import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import solid from "vite-plugin-solid";
import { defineConfig } from "vitest/config";

const host = process.env.TAURI_DEV_HOST;

/**
 * Data files pdf.js loads by name at run time (src/viewers/pdfjs.ts), served
 * and bundled under `pdfjs/`: CJK character maps and the JS image decoders.
 */
function pdfjsAssets(): Plugin {
  const root = fileURLToPath(new URL("./node_modules/pdfjs-dist/", import.meta.url));
  const pick = (dir: string, keep: RegExp) =>
    readdirSync(root + dir)
      .filter((f) => keep.test(f))
      .map((f) => `${dir}/${f}`);
  const files = [
    ...pick("cmaps", /\.bcmap$|^LICENSE/),
    ...pick("wasm", /_nowasm_fallback\.js$|^LICENSE_.*(JBIG2|OPENJPEG)$/),
  ];
  return {
    name: "tergen:pdfjs-assets",
    configureServer(server) {
      server.middlewares.use("/pdfjs/", (req, res, next) => {
        const file = (req.url ?? "").replace(/^\//, "").replace(/\?.*$/, "");
        if (!files.includes(file)) return next();
        res.setHeader(
          "Content-Type",
          file.endsWith(".js") ? "text/javascript" : "application/octet-stream",
        );
        res.end(readFileSync(root + file));
      });
    },
    generateBundle() {
      for (const f of files)
        this.emitFile({ type: "asset", fileName: `pdfjs/${f}`, source: readFileSync(root + f) });
    },
  };
}

export default defineConfig({
  plugins: [solid(), pdfjsAssets()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**", "**/crates/**", "**/target/**", "**/docs/**"] },
  },
  // pdf.js starts its worker as a module.
  worker: { format: "es" },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: process.env.TAURI_ENV_PLATFORM === "windows" ? "chrome105" : "safari15",
    minify: !process.env.TAURI_ENV_DEBUG,
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});

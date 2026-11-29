#!/usr/bin/env node
// Build src/explorer/catppuccin/icons.json from a checkout of
// https://github.com/catppuccin/vscode-icons (MIT): outline icons, Mocha
// colors for dark themes and Latte for light ones.
//
//   git clone --depth 1 https://github.com/catppuccin/vscode-icons /tmp/cat
//   node scripts/gen-file-icons.mjs /tmp/cat
//
// The icon associations are TypeScript data. They are read with the
// TypeScript parser and evaluated as plain literals; no code from the
// checkout is executed. Output shape (see src/explorer/icons.tsx):
//   { ext, names, folders, dark: { icon: svg }, light: { icon: svg } }
//   with "_file", "_folder", "_folder_open" and "folder_<name>[_open]" icons.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

const repo = process.argv[2];
if (!repo) {
  console.error("usage: node scripts/gen-file-icons.mjs <catppuccin/vscode-icons checkout>");
  process.exit(1);
}

/** Evaluate an object/array/string literal; anything else is an error. */
function literal(node) {
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return literal(node.expression);
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isArrayLiteralExpression(node)) return node.elements.map(literal);
  if (ts.isObjectLiteralExpression(node)) {
    const out = {};
    for (const p of node.properties) {
      if (!ts.isPropertyAssignment(p)) throw new Error(`unsupported property: ${p.getText()}`);
      const key = ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name) ? p.name.text : null;
      if (key === null) throw new Error(`unsupported key: ${p.name.getText()}`);
      out[key] = literal(p.initializer);
    }
    return out;
  }
  throw new Error(`not a literal: ${node.getText()}`);
}

/** The literal assigned to `const <name>` in a source file. */
function readConst(file, name) {
  const src = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  for (const st of src.statements) {
    if (!ts.isVariableStatement(st)) continue;
    for (const d of st.declarationList.declarations) {
      if (ts.isIdentifier(d.name) && d.name.text === name && d.initializer) return literal(d.initializer);
    }
  }
  throw new Error(`${name} not found in ${file}`);
}

// VS Code maps some files through language ids; we only know file names.
const LANG_EXT = {
  javascript: ["js", "mjs", "cjs"],
  javascriptreact: ["jsx"],
  typescript: ["ts", "mts", "cts"],
  typescriptreact: ["tsx"],
  json: ["json"],
  jsonc: ["jsonc"],
  markdown: ["md", "markdown"],
  rust: ["rs"],
  go: ["go"],
  python: ["py", "pyi"],
  shellscript: ["sh", "bash", "zsh"],
  html: ["html", "htm"],
  css: ["css"],
  scss: ["scss"],
  yaml: ["yaml", "yml"],
  toml: ["toml"],
  xml: ["xml"],
  sql: ["sql"],
  c: ["c", "h"],
  cpp: ["cpp", "cc", "cxx", "hpp", "hh"],
  csharp: ["cs"],
  java: ["java"],
  kotlin: ["kt", "kts"],
  swift: ["swift"],
  ruby: ["rb"],
  php: ["php"],
  lua: ["lua"],
  dart: ["dart"],
  vue: ["vue"],
  svelte: ["svelte"],
  dockerfile: ["dockerfile"],
  makefile: ["mk"],
};

const fileIcons = readConst(join(repo, "src/defaults/fileIcons.ts"), "fileIcons");
const folderIcons = readConst(join(repo, "src/defaults/folderIcons.ts"), "folderIcons");

const ext = {};
const names = {};
const folders = {};
// Language guesses first, so explicit extensions and names win.
for (const [icon, a] of Object.entries(fileIcons)) {
  for (const l of a.languageIds ?? []) for (const e of LANG_EXT[l] ?? []) ext[e] ??= icon;
}
for (const [icon, a] of Object.entries(fileIcons)) {
  for (const e of a.fileExtensions ?? []) ext[e.toLowerCase()] = icon;
  for (const n of a.fileNames ?? []) names[n.toLowerCase()] = icon;
}
for (const [icon, a] of Object.entries(folderIcons)) {
  for (const n of a.folderNames ?? []) folders[n.toLowerCase()] = `folder_${icon}`;
}

/** Every icon in a flavor folder, whitespace squeezed. */
function svgs(flavor) {
  const dir = join(repo, "icons", flavor);
  const out = {};
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".svg")) continue;
    out[f.slice(0, -4)] = readFileSync(join(dir, f), "utf8").replace(/>\s+</g, "><").trim();
  }
  return out;
}

const dark = svgs("mocha");
const light = svgs("latte");
const used = new Set(["_file", "_folder", "_folder_open"]);
for (const i of [...Object.values(ext), ...Object.values(names)]) used.add(i);
for (const f of Object.values(folders)) used.add(f).add(`${f}_open`);
const pick = (all) => Object.fromEntries([...used].filter((k) => all[k]).map((k) => [k, all[k]]));

const dest = "src/explorer/catppuccin";
mkdirSync(dest, { recursive: true });
writeFileSync(
  join(dest, "icons.json"),
  `${JSON.stringify({ ext, names, folders, dark: pick(dark), light: pick(light) })}\n`,
);
copyFileSync(join(repo, "LICENSE"), join(dest, "LICENSE"));
console.log(
  `${Object.keys(pick(dark)).length} icons, ${Object.keys(ext).length} extensions, ${Object.keys(names).length} names, ${Object.keys(folders).length} folders`,
);

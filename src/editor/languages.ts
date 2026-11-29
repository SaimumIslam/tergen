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
  dockerfile: {
    id: "dockerfile",
    name: "Dockerfile",
    load: () =>
      legacy(async () => (await import("@codemirror/legacy-modes/mode/dockerfile")).dockerFile),
  },
  dockercompose: {
    id: "dockercompose",
    name: "Docker Compose",
    load: async () => (await import("@codemirror/lang-yaml")).yaml(),
  },
  diff: {
    id: "diff",
    name: "Diff",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/diff")).diff),
  },
  env: {
    id: "env",
    name: "Env",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  },
  gitattributes: {
    id: "gitattributes",
    name: "Git Attributes",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  },
  gitcommit: {
    id: "gitcommit",
    name: "Git Commit",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  },
  gitconfig: {
    id: "gitconfig",
    name: "Git Config",
    load: () =>
      legacy(async () => (await import("@codemirror/legacy-modes/mode/properties")).properties),
  },
  gitignore: {
    id: "gitignore",
    name: "Git Ignore",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  },
  gitrebase: {
    id: "gitrebase",
    name: "Git Rebase",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  },
  gomod: {
    id: "gomod",
    name: "Go Mod",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/go")).go),
  },
  gowork: {
    id: "gowork",
    name: "Go Work",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/go")).go),
  },
  ini: {
    id: "ini",
    name: "INI",
    load: () =>
      legacy(async () => (await import("@codemirror/legacy-modes/mode/properties")).properties),
  },
  properties: {
    id: "properties",
    name: "Properties",
    load: () =>
      legacy(async () => (await import("@codemirror/legacy-modes/mode/properties")).properties),
  },
  makefile: {
    id: "makefile",
    name: "Makefile",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/shell")).shell),
  },
  sql: {
    id: "sql",
    name: "SQL",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/sql")).standardSQL),
  },
  xml: {
    id: "xml",
    name: "XML",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/xml")).xml),
  },
  scss: {
    id: "scss",
    name: "SCSS",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/css")).sCSS),
  },
  less: {
    id: "less",
    name: "Less",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/css")).less),
  },
  sass: {
    id: "sass",
    name: "Sass",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/sass")).sass),
  },
  stylus: {
    id: "stylus",
    name: "Stylus",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/stylus")).stylus),
  },
  pug: {
    id: "pug",
    name: "Pug",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/pug")).pug),
  },
  jinja: {
    id: "jinja",
    name: "Jinja",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/jinja2")).jinja2),
  },
  java: {
    id: "java",
    name: "Java",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).java),
  },
  csharp: {
    id: "csharp",
    name: "C#",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).csharp),
  },
  scala: {
    id: "scala",
    name: "Scala",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).scala),
  },
  dart: {
    id: "dart",
    name: "Dart",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).dart),
  },
  objectivec: {
    id: "objectivec",
    name: "Objective-C",
    load: () =>
      legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).objectiveC),
  },
  glsl: {
    id: "glsl",
    name: "GLSL",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clike")).shader),
  },
  groovy: {
    id: "groovy",
    name: "Groovy",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/groovy")).groovy),
  },
  ruby: {
    id: "ruby",
    name: "Ruby",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/ruby")).ruby),
  },
  lua: {
    id: "lua",
    name: "Lua",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/lua")).lua),
  },
  perl: {
    id: "perl",
    name: "Perl",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/perl")).perl),
  },
  powershell: {
    id: "powershell",
    name: "PowerShell",
    load: () =>
      legacy(async () => (await import("@codemirror/legacy-modes/mode/powershell")).powerShell),
  },
  r: {
    id: "r",
    name: "R",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/r")).r),
  },
  julia: {
    id: "julia",
    name: "Julia",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/julia")).julia),
  },
  haskell: {
    id: "haskell",
    name: "Haskell",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/haskell")).haskell),
  },
  elm: {
    id: "elm",
    name: "Elm",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/elm")).elm),
  },
  ocaml: {
    id: "ocaml",
    name: "OCaml",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/mllike")).oCaml),
  },
  fsharp: {
    id: "fsharp",
    name: "F#",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/mllike")).fSharp),
  },
  clojure: {
    id: "clojure",
    name: "Clojure",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/clojure")).clojure),
  },
  scheme: {
    id: "scheme",
    name: "Scheme",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/scheme")).scheme),
  },
  commonlisp: {
    id: "commonlisp",
    name: "Common Lisp",
    load: () =>
      legacy(async () => (await import("@codemirror/legacy-modes/mode/commonlisp")).commonLisp),
  },
  erlang: {
    id: "erlang",
    name: "Erlang",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/erlang")).erlang),
  },
  crystal: {
    id: "crystal",
    name: "Crystal",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/crystal")).crystal),
  },
  coffeescript: {
    id: "coffeescript",
    name: "CoffeeScript",
    load: () =>
      legacy(async () => (await import("@codemirror/legacy-modes/mode/coffeescript")).coffeeScript),
  },
  d: {
    id: "d",
    name: "D",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/d")).d),
  },
  pascal: {
    id: "pascal",
    name: "Pascal",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/pascal")).pascal),
  },
  fortran: {
    id: "fortran",
    name: "Fortran",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/fortran")).fortran),
  },
  vb: {
    id: "vb",
    name: "Visual Basic",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/vb")).vb),
  },
  tcl: {
    id: "tcl",
    name: "Tcl",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/tcl")).tcl),
  },
  verilog: {
    id: "verilog",
    name: "Verilog",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/verilog")).verilog),
  },
  vhdl: {
    id: "vhdl",
    name: "VHDL",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/vhdl")).vhdl),
  },
  octave: {
    id: "octave",
    name: "MATLAB/Octave",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/octave")).octave),
  },
  latex: {
    id: "latex",
    name: "LaTeX",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/stex")).stex),
  },
  cmake: {
    id: "cmake",
    name: "CMake",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/cmake")).cmake),
  },
  nginx: {
    id: "nginx",
    name: "Nginx",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/nginx")).nginx),
  },
  protobuf: {
    id: "protobuf",
    name: "Protocol Buffers",
    load: () =>
      legacy(async () => (await import("@codemirror/legacy-modes/mode/protobuf")).protobuf),
  },
  gherkin: {
    id: "gherkin",
    name: "Gherkin",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/gherkin")).gherkin),
  },
  http: {
    id: "http",
    name: "HTTP",
    load: () => legacy(async () => (await import("@codemirror/legacy-modes/mode/http")).http),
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
  diff: "diff",
  patch: "diff",
  ini: "ini",
  cfg: "ini",
  conf: "ini",
  properties: "properties",
  mk: "makefile",
  sql: "sql",
  xml: "xml",
  svg: "xml",
  plist: "xml",
  xsd: "xml",
  xsl: "xml",
  csproj: "xml",
  scss: "scss",
  less: "less",
  sass: "sass",
  styl: "stylus",
  pug: "pug",
  jade: "pug",
  jinja: "jinja",
  jinja2: "jinja",
  j2: "jinja",
  java: "java",
  cs: "csharp",
  scala: "scala",
  sc: "scala",
  dart: "dart",
  m: "objectivec",
  mm: "objectivec",
  glsl: "glsl",
  vert: "glsl",
  frag: "glsl",
  groovy: "groovy",
  gradle: "groovy",
  rb: "ruby",
  rake: "ruby",
  gemspec: "ruby",
  lua: "lua",
  pl: "perl",
  pm: "perl",
  ps1: "powershell",
  psm1: "powershell",
  r: "r",
  jl: "julia",
  hs: "haskell",
  elm: "elm",
  ml: "ocaml",
  mli: "ocaml",
  fs: "fsharp",
  fsx: "fsharp",
  fsi: "fsharp",
  clj: "clojure",
  cljs: "clojure",
  cljc: "clojure",
  edn: "clojure",
  scm: "scheme",
  ss: "scheme",
  rkt: "scheme",
  lisp: "commonlisp",
  el: "commonlisp",
  erl: "erlang",
  hrl: "erlang",
  cr: "crystal",
  coffee: "coffeescript",
  d: "d",
  pas: "pascal",
  pp: "pascal",
  f90: "fortran",
  f95: "fortran",
  f: "fortran",
  for: "fortran",
  vb: "vb",
  bas: "vb",
  tcl: "tcl",
  v: "verilog",
  sv: "verilog",
  vhd: "vhdl",
  vhdl: "vhdl",
  matlab: "octave",
  tex: "latex",
  sty: "latex",
  cls: "latex",
  cmake: "cmake",
  proto: "protobuf",
  feature: "gherkin",
  http: "http",
  env: "env",
  dockerfile: "dockerfile",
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
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  "docker-compose.yml": "dockercompose",
  "docker-compose.yaml": "dockercompose",
  "compose.yml": "dockercompose",
  "compose.yaml": "dockercompose",
  ".env": "env",
  ".gitattributes": "gitattributes",
  commit_editmsg: "gitcommit",
  merge_msg: "gitcommit",
  tag_editmsg: "gitcommit",
  "git-rebase-todo": "gitrebase",
  ".gitconfig": "gitconfig",
  ".gitmodules": "gitconfig",
  ".gitignore": "gitignore",
  ".dockerignore": "gitignore",
  ".npmignore": "gitignore",
  ".prettierignore": "gitignore",
  ".eslintignore": "gitignore",
  "go.mod": "gomod",
  "go.work": "gowork",
  "go.sum": "gomod",
  makefile: "makefile",
  gnumakefile: "makefile",
  ".editorconfig": "ini",
  "cmakelists.txt": "cmake",
  "nginx.conf": "nginx",
  gemfile: "ruby",
  rakefile: "ruby",
  podfile: "ruby",
  vagrantfile: "ruby",
  jenkinsfile: "groovy",
};

/** Language for a path, by file name, then extension, then shebang. */
export function languageFor(path: string, firstLine = ""): LanguageInfo | null {
  const name = (path.split("/").pop() ?? path).toLowerCase();
  const byName = BY_NAME[name];
  if (byName) return LANGS[byName] ?? null;
  if (name.startsWith(".env.")) return LANGS.env ?? null;
  if (name.startsWith("dockerfile.")) return LANGS.dockerfile ?? null;
  if (name.startsWith("docker-compose.") && /\.ya?ml$/.test(name))
    return LANGS.dockercompose ?? null;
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

/** Sample file name per language, for its icon in pickers. */
const SAMPLE: Record<string, string> = {
  html: "a.html",
  css: "a.css",
  javascript: "a.js",
  jsx: "a.jsx",
  typescript: "a.ts",
  tsx: "a.tsx",
  json: "a.json",
  markdown: "a.md",
  yaml: "a.yaml",
  toml: "a.toml",
  kotlin: "a.kt",
  swift: "a.swift",
  c: "a.c",
  cpp: "a.cpp",
  rust: "a.rs",
  go: "a.go",
  python: "a.py",
  shell: "a.sh",
  dockerfile: "Dockerfile",
  dockercompose: "docker-compose.yml",
  diff: "a.diff",
  env: ".env",
  gitattributes: ".gitattributes",
  gitcommit: "COMMIT_EDITMSG",
  gitconfig: ".gitconfig",
  gitignore: ".gitignore",
  gitrebase: "git-rebase-todo",
  gomod: "go.mod",
  gowork: "go.work",
  ini: "a.ini",
  properties: "a.properties",
  makefile: "Makefile",
  sql: "a.sql",
  xml: "a.xml",
  scss: "a.scss",
  less: "a.less",
  sass: "a.sass",
  stylus: "a.styl",
  pug: "a.pug",
  jinja: "a.jinja",
  java: "a.java",
  csharp: "a.cs",
  scala: "a.scala",
  dart: "a.dart",
  objectivec: "a.m",
  glsl: "a.glsl",
  groovy: "a.groovy",
  ruby: "a.rb",
  lua: "a.lua",
  perl: "a.pl",
  powershell: "a.ps1",
  r: "a.r",
  julia: "a.jl",
  haskell: "a.hs",
  elm: "a.elm",
  ocaml: "a.ml",
  fsharp: "a.fs",
  clojure: "a.clj",
  scheme: "a.scm",
  commonlisp: "a.lisp",
  erlang: "a.erl",
  crystal: "a.cr",
  coffeescript: "a.coffee",
  d: "a.d",
  pascal: "a.pas",
  fortran: "a.f90",
  vb: "a.vb",
  tcl: "a.tcl",
  verilog: "a.v",
  vhdl: "a.vhd",
  octave: "a.matlab",
  latex: "a.tex",
  cmake: "CMakeLists.txt",
  nginx: "nginx.conf",
  protobuf: "a.proto",
  gherkin: "a.feature",
  http: "a.http",
};

export const languageIconFile = (id: string | null): string => (id && SAMPLE[id]) || "a.txt";

/** Every bundled language, by name. */
export function allLanguages(): LanguageInfo[] {
  return Object.values(LANGS).sort((a, b) => a.name.localeCompare(b.name));
}

export const languageById = (id: string): LanguageInfo | null => LANGS[id] ?? null;

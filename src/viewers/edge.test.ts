/** Edge cases for the viewer parsers (Phase 11). */
import { describe, expect, it } from "vitest";
import { isExternal, lineFragment, resolveProjectPath } from "./common";
import { dockerInstructions, parseDockerfile } from "./dockerfile";
import { envExample, isSecretKey, parseEnv } from "./env";
import { detectJsonIndent, jsonPath, parseJson, stringify } from "./json";
import {
  defaultMode,
  imageType,
  isEnvFile,
  isPdf,
  showsSource,
  showsViewer,
  viewerFor,
} from "./kinds";
import { type Block, type Inline, parseMarkdown, plainText, slug } from "./markdown";
import { parseFor } from "./parse";
import { layout, parseWorkflow } from "./workflow";

// ---------- kinds ----------

describe("viewerFor edge cases", () => {
  it("is case-insensitive on extensions, exact on special names", () => {
    expect(viewerFor("docs/GUIDE.MD")).toBe("markdown");
    expect(viewerFor("a.markdown")).toBe("markdown");
    expect(viewerFor("x.JSONC")).toBe("json");
    expect(viewerFor("DOCKERFILE")).toBe("dockerfile");
    expect(viewerFor("Containerfile")).toBe("dockerfile");
    expect(imageType("logo.PNG")).toBe("image/png");
    expect(imageType("photo.jpeg")).toBe("image/jpeg");
    expect(imageType("vector.svg")).toBeNull(); // SVG is text with a preview
    expect(isPdf("docs/Spec.PDF")).toBe(true);
    expect(isPdf("pdf")).toBe(false);
    expect(viewerFor("a.pdf")).toBeNull(); // its own tab kind, not a text viewer
  });
  it("doesn't mistake look-alikes", () => {
    expect(viewerFor(".envrc")).toBeNull();
    expect(isEnvFile(".environment")).toBe(false);
    expect(isEnvFile("prod.env")).toBe(true);
    expect(viewerFor("dockerfile-notes.txt")).toBeNull();
    expect(viewerFor("README")).toBeNull();
    expect(viewerFor(".md")).toBeNull(); // dotfile named ".md" has no extension
    expect(viewerFor("package.json.bak")).toBeNull();
    expect(imageType("png")).toBeNull();
  });
  it("only treats top-level workflow folders as workflows", () => {
    expect(viewerFor(".github/workflows/ci.yaml")).toBe("workflow");
    expect(viewerFor("sub/project/.github/workflows/ci.yml")).toBe("workflow");
    expect(viewerFor(".gitea/workflows/build.yml")).toBe("workflow");
    expect(viewerFor(".github/workflows/nested/ci.yml")).toBeNull();
    expect(viewerFor(".github/ISSUE_TEMPLATE/bug.yml")).toBeNull();
    expect(viewerFor("github/workflows/ci.yml")).toBeNull();
  });
  it("modes", () => {
    expect(defaultMode("markdown")).toBe("preview");
    expect(defaultMode("json")).toBe("tree");
    expect(defaultMode("env")).toBe("visual");
    expect(showsSource("split") && showsViewer("split")).toBe(true);
    expect(showsViewer("source")).toBe(false);
    expect(showsSource("tree")).toBe(false);
  });
});

// ---------- links ----------

describe("link resolution edge cases", () => {
  it("handles empty, fragments, queries and bad escapes", () => {
    expect(resolveProjectPath("docs/a.md", "")).toBe("docs/a.md");
    expect(resolveProjectPath("docs/a.md", "#top")).toBe("docs/a.md");
    expect(resolveProjectPath("docs/a.md", "b.md?raw=1")).toBe("docs/b.md");
    expect(resolveProjectPath("docs/a.md", "100%25.md")).toBe("docs/100%.md");
    expect(resolveProjectPath("docs/a.md", "bad%zz.md")).toBe("docs/bad%zz.md");
    expect(resolveProjectPath("docs/a.md", ".//./x//y.md")).toBe("docs/x/y.md");
    expect(resolveProjectPath("a.md", "..")).toBeNull();
    expect(resolveProjectPath("docs/a.md", "..")).toBe("");
  });
  it("recognises schemes and line fragments", () => {
    expect(isExternal("https://x")).toBe(true);
    expect(isExternal("javascript:alert(1)")).toBe(true);
    expect(isExternal("mailto:a@b.c")).toBe(true);
    expect(isExternal("C:/x")).toBe(true); // treated as external, never opened
    expect(isExternal("./a.md")).toBe(false);
    expect(lineFragment("a.ts")).toBeUndefined();
    expect(lineFragment("a.ts#L0")).toBe(0);
    expect(lineFragment("a.ts#section")).toBeUndefined();
  });
});

// ---------- JSON ----------

describe("JSON parser edge cases", () => {
  it("accepts all value forms", () => {
    for (const src of [
      "0",
      "-0",
      "1e10",
      "-1.5E-3",
      '""',
      "[]",
      "{}",
      "null",
      "true",
      '"\\u00e9\\ud83d\\ude00"',
    ]) {
      expect(parseJson(src).error, src).toBeNull();
    }
    const p = parseJson('"\\ud83d\\ude00 \\t\\"\\\\\\/"');
    expect(p.root).toMatchObject({ type: "string", value: '😀 \t"\\/' });
  });
  it("rejects what JSON rejects", () => {
    const bad = [
      "01",
      "-",
      "+1",
      "1.",
      ".5",
      "NaN",
      "'x'",
      "[1 2]",
      "[,]",
      "{,}",
      '{"a"}',
      '{"a":}',
      "{a: 1}",
      '"\\x"',
      '"\\u12"',
      '"a\nb"',
      "[1]]",
      "/* open",
      '"open',
    ];
    for (const src of bad) expect(parseJson(src).error, src).not.toBeNull();
  });
  it("handles BOM, CRLF and comment-only whitespace", () => {
    const p = parseJson('\ufeff// c\r\n{\r\n  "a": 1 /* b */\r\n}\r\n');
    expect(p.error).toBeNull();
    expect(p.jsonc).toBe(true);
    if (p.root?.type === "object") expect(p.root.entries[0]?.keyLine).toBe(3);
  });
  it("counts lines through block comments for error positions", () => {
    const p = parseJson("/*\n\n*/ {\n x }");
    expect(p.errorLine).toBe(4);
  });
  it("caps nesting instead of overflowing the stack", () => {
    const deep = `${"[".repeat(600)}${"]".repeat(600)}`;
    expect(parseJson(deep).error).toMatch(/Nested too deeply/);
    const ok = `${"[".repeat(500)}${"]".repeat(500)}`;
    expect(parseJson(ok).error).toBeNull();
  });
  it("keeps duplicate keys (shown as written)", () => {
    const p = parseJson('{"a":1,"a":2}');
    expect(p.root?.type === "object" && p.root.entries.length).toBe(2);
  });
  it("stringify round-trips odd strings and sorts by code unit", () => {
    const p = parseJson('{"b":"\\u0000\\u2028","B":1,"á":2,"":3}');
    expect(p.root && stringify(p.root, 0)).toBe('{"b":"\\u0000\u2028","B":1,"á":2,"":3}');
    expect(p.root && stringify(p.root, 0, true)).toBe('{"":3,"B":1,"b":"\\u0000\u2028","á":2}');
    expect(parseJson(p.root ? stringify(p.root, 2, true) : "").error).toBeNull();
  });
  it("sorts nested objects but never array order", () => {
    const p = parseJson('{"z":[{"b":1,"a":2},3,1]}');
    expect(p.root && stringify(p.root, 0, true)).toBe('{"z":[{"a":2,"b":1},3,1]}');
  });
  it("paths quote keys that aren't identifiers", () => {
    expect(jsonPath([])).toBe("$");
    expect(jsonPath(["", "1a", "a-b", "$ok", 'q"'])).toBe('$[""]["1a"]["a-b"].$ok["q\\""]');
  });
  it("detects indentation", () => {
    expect(detectJsonIndent('{\n    "a": 1\n}')).toBe(4);
    expect(detectJsonIndent('{\n\t"a": 1\n}')).toBe(2); // tabs: default
    expect(detectJsonIndent('{"a":1}')).toBe(2);
  });
});

// ---------- Markdown ----------

const kinds = (b: Block[]) => b.map((x) => x.t);
const firstP = (src: string): Inline[] => {
  const b = parseMarkdown(src).blocks[0];
  if (b?.t !== "p" && b?.t !== "heading") throw new Error(`not a paragraph: ${b?.t}`);
  return b.c;
};

describe("Markdown edge cases", () => {
  it("handles empty and whitespace-only documents", () => {
    expect(parseMarkdown("").blocks).toEqual([]);
    expect(parseMarkdown("\n\n   \n").blocks).toEqual([]);
    expect(parseMarkdown("").words).toBe(0);
  });
  it("reads setext headings and strips closing hashes", () => {
    const d = parseMarkdown("Title\n=====\n\nSub\n---\n\n## Closed ##\n");
    expect(d.blocks).toMatchObject([
      { t: "heading", level: 1, id: "title" },
      { t: "heading", level: 2, id: "sub" },
      { t: "heading", level: 2, id: "closed", c: [{ t: "text", s: "Closed" }] },
    ]);
  });
  it("makes GitHub-style unique slugs", () => {
    expect(slug("Hello, World!")).toBe("hello-world");
    expect(slug("  Ünïcode — dash  ")).toBe("ünïcode--dash");
    const d = parseMarkdown("# A\n# A\n# A");
    expect(d.blocks.map((b) => (b.t === "heading" ? b.id : ""))).toEqual(["a", "a-1", "a-2"]);
  });
  it("normalises CRLF documents", () => {
    const d = parseMarkdown("# H\r\n\r\nline one\r\nline two\r\n");
    expect(kinds(d.blocks)).toEqual(["heading", "p"]);
    const p = d.blocks[1];
    expect(p?.t === "p" && plainText(p.c)).toBe("line one\nline two");
  });
  it("resolves reference links case-insensitively and leaves unknown ones as text", () => {
    const c = firstP("[A][Ref] [b][nope] [Ref]\n\n[ref]: <https://x.y/a b> 'T'");
    expect(c[0]).toMatchObject({ t: "link", href: "https://x.y/a b", title: "T" });
    expect(plainText(c)).toBe("A [b][nope] Ref");
  });
  it("parses autolinks, emails and bare URLs", () => {
    const c = firstP("<https://a.b> <me@x.io> www.c.d");
    const links = c.filter((x) => x.t === "link");
    expect(links.map((l) => (l.t === "link" ? l.href : ""))).toEqual([
      "https://a.b",
      "mailto:me@x.io",
      "https://www.c.d",
    ]);
  });
  it("handles nested emphasis, code padding and hard breaks", () => {
    const c = firstP("***both*** `` a`b `` end  \nnext\\\nlast");
    expect(c[0]).toMatchObject({ t: "em", c: [{ t: "strong" }] });
    expect(c.find((x) => x.t === "code")).toEqual({ t: "code", s: "a`b" });
    expect(c.filter((x) => x.t === "br")).toHaveLength(2);
  });
  it("decodes numeric entities and keeps unknown ones", () => {
    expect(plainText(firstP("&#65;&#x42;&copy;&bogus;&#0;"))).toBe("AB©&bogus;&#0;");
  });
  it("doesn't turn image alt into a link", () => {
    const c = firstP('![alt *x*](a.png "t")');
    expect(c).toEqual([{ t: "img", src: "a.png", alt: "alt x", title: "t" }]);
  });
  it("normalises ragged tables and empty cells", () => {
    const d = parseMarkdown(
      "| a | b | c |\n|---|---|---|\n| 1 |\n| | 2 | 3 | 4 |\n| x \\| y | | |",
    );
    const t = d.blocks[0];
    expect(t?.t).toBe("table");
    if (t?.t !== "table") return;
    expect(t.align).toEqual([null, null, null]);
    expect(t.rows.map((r) => r.length)).toEqual([3, 3, 3]);
    expect(plainText(t.rows[0]?.[0] ?? [])).toBe("1");
    expect(t.rows[0]?.[1]).toEqual([]);
    expect(plainText(t.rows[1]?.[1] ?? [])).toBe("2");
    expect(plainText(t.rows[2]?.[0] ?? [])).toBe("x | y");
  });
  it("keeps ordered list start and loose items", () => {
    const d = parseMarkdown("7. a\n8. b\n\n   para\n");
    expect(d.blocks[0]).toMatchObject({ t: "list", ordered: true, start: 7 });
    const l = d.blocks[0];
    expect(l?.t === "list" && l.items[1]?.blocks.length).toBe(2);
  });
  it("de-indents fenced code inside lists and indented code", () => {
    const d = parseMarkdown(
      "- item\n\n  ```js\n  a()\n\n    b()\n  ```\n\npara\n\n    indented\n      more\n",
    );
    const list = d.blocks[0];
    const code = list?.t === "list" ? list.items[0]?.blocks[1] : undefined;
    expect(code).toMatchObject({ t: "code", lang: "js", code: "a()\n\n  b()" });
    expect(d.blocks[2]).toMatchObject({ t: "code", lang: "", code: "indented\n  more" });
    // Fences inside blockquotes keep every line too.
    const q = parseMarkdown("> ```\n> one\n> two\n> ```").blocks[0];
    expect(q?.t === "quote" && q.blocks[0]).toMatchObject({ t: "code", code: "one\ntwo" });
  });
  it("keeps fenced code with no closing fence and info strings", () => {
    const d = parseMarkdown("```python title=x\nprint(1)\n");
    expect(d.blocks[0]).toMatchObject({ t: "code", lang: "python", code: "print(1)\n" });
  });
  it("passes raw HTML blocks through for the sanitizer, drops comments", () => {
    const d = parseMarkdown(
      "<details>\n<summary>S</summary>\nbody\n</details>\n\n<!-- hidden -->\n\ntext",
    );
    expect(d.blocks[0]?.t).toBe("html");
    expect(kinds(d.blocks)).not.toContain("comment");
    expect(d.blocks.at(-1)).toMatchObject({ t: "p" });
  });
  it("records 1-based source lines for blocks", () => {
    const d = parseMarkdown("a\n\n\n# b\n\n- c");
    expect(d.blocks.map((b) => b.line)).toEqual([1, 4, 6]);
  });
  it("doesn't count code or punctuation as words", () => {
    expect(parseMarkdown("one two\n\n```\nnot counted at all\n```\n\n- three --- *").words).toBe(3);
  });
});

// ---------- Dockerfile ----------

describe("Dockerfile edge cases", () => {
  it("handles empty files and files without FROM", () => {
    expect(parseDockerfile("")).toMatchObject({ stages: [], instructions: 0, hints: [] });
    const d = parseDockerfile("ARG X=1\nRUN echo");
    expect(d.stages).toEqual([]);
    expect(d.instructions).toBe(2);
  });
  it("honours the escape directive", () => {
    const rows = dockerInstructions(
      "# escape=`\nFROM mcr.microsoft.com/windows\nRUN dir `\n  c:\\",
    );
    expect(rows[1]).toEqual({ ins: "RUN", arg: "dir c:\\", line: 3 });
  });
  it("ignores escape after the first instruction", () => {
    const rows = dockerInstructions("FROM a\n# escape=`\nRUN x \\\n  y");
    expect(rows[1]?.arg).toBe("x y");
  });
  it("keeps heredocs whole", () => {
    const rows = dockerInstructions("FROM a\nRUN <<EOF\nset -e\napt-get update\nEOF\nCMD x");
    expect(rows[1]).toMatchObject({ ins: "RUN", line: 2 });
    expect(rows[1]?.arg).toContain("apt-get update\nEOF");
    expect(rows[2]).toMatchObject({ ins: "CMD", line: 6 });
  });
  it("survives a continuation at end of file", () => {
    expect(dockerInstructions("FROM a\nRUN x \\")).toEqual([
      { ins: "FROM", arg: "a", line: 1 },
      { ins: "RUN", arg: "x", line: 2 },
    ]);
  });
  it("doesn't hint for stage references, scratch, variables or digests", () => {
    const d = parseDockerfile(
      "ARG BASE=node:20\nFROM $BASE AS Build\nFROM BUILD\nFROM scratch\nCOPY --from=build /a /a\nUSER 1000",
    );
    expect(d.hints).toEqual([]);
    expect(parseDockerfile("FROM node@sha256:abc\nUSER x").hints).toEqual([]);
    expect(parseDockerfile("FROM registry:5000/img\nUSER x").hints[0]?.text).toMatch(
      /no fixed tag/,
    );
    expect(parseDockerfile("FROM registry:5000/img:1.2\nUSER x").hints[0]?.text).toMatch(/digest/);
  });
  it("combines ENTRYPOINT and CMD and tolerates bad exec form", () => {
    const d = parseDockerfile('FROM scratch\nENTRYPOINT ["/app"]\nCMD ["--port", "80"]');
    expect(d.runs).toBe("/app --port 80");
    expect(parseDockerfile('FROM scratch\nCMD ["broken"').runs).toBe('["broken"');
  });
  it("only uses the final stage for facts", () => {
    const d = parseDockerfile("FROM a:1 AS one\nEXPOSE 1\nUSER u\nCMD one\nFROM b:2\nCMD two");
    expect(d.exposes).toEqual([]);
    expect(d.runs).toBe("two");
    expect(d.user).toBeNull();
    expect(d.finalBase).toBe("b:2");
  });
});

// ---------- .env ----------

describe(".env edge cases", () => {
  it("handles CRLF, spaces around =, = in values and dotted keys", () => {
    const v = parseEnv("A = 1\r\nURL=postgres://u:p@h/db?x=1\r\nspring.profile=dev\r\n");
    expect(v.map((x) => [x.key, x.value])).toEqual([
      ["A", "1"],
      ["URL", "postgres://u:p@h/db?x=1"],
      ["spring.profile", "dev"],
    ]);
  });
  it("keeps # inside quotes and single quotes literal", () => {
    const v = parseEnv(`A="x # y"\nB='a\\nb'\nC=x#y`);
    expect(v.map((x) => x.value)).toEqual(["x # y", "a\\nb", "x#y"]);
  });
  it("reads an unterminated quote to the end of the file", () => {
    const v = parseEnv('A="never closed\nB=2');
    expect(v).toHaveLength(1);
    expect(v[0]?.value).toBe("never closed\nB=2");
  });
  it("resets descriptions on blank and invalid lines", () => {
    const v = parseEnv("# about A\n\nA=1\n# about B\nnot a var\nB=2\n# for C\n# second line\nC=3");
    expect(v.map((x) => x.description)).toEqual(["", "", "for C second line"]);
  });
  it("keeps duplicate keys in order", () => {
    expect(parseEnv("A=1\nA=2").map((x) => x.value)).toEqual(["1", "2"]);
  });
  it("rejects keys starting with a digit", () => {
    expect(parseEnv("1A=x")).toEqual([]);
  });
  it("masks by key name only", () => {
    for (const k of [
      "GITHUB_TOKEN",
      "db_password",
      "AWS_SECRET_ACCESS_KEY",
      "SENTRY_DSN",
      "MONGO_URI",
    ])
      expect(isSecretKey(k), k).toBe(true);
    for (const k of ["PORT", "NODE_ENV", "LOG_LEVEL", "HOST"])
      expect(isSecretKey(k), k).toBe(false);
  });
  it("example of an empty file is just a newline", () => {
    expect(envExample([])).toBe("\n");
  });
});

// ---------- workflow ----------

/** A GitHub Actions expression (built so it does not read as a JS template). */
const GH_EXPR = ["$", "{{ fromJson(needs.x.outputs.m) }}"].join("");

describe("workflow edge cases", () => {
  it("accepts every form of `on`", () => {
    const list = parseWorkflow("on: [push, pull_request]\njobs: {}");
    expect(list.ok && list.workflow.triggers.map((t) => t.event)).toEqual(["push", "pull_request"]);
    const cron = parseWorkflow(
      "on:\n  schedule:\n    - cron: '0 0 * * *'\n    - cron: '5 4 * * 1'\njobs: {}",
    );
    expect(cron.ok && cron.workflow.triggers[0]).toMatchObject({
      event: "schedule",
      detail: "0 0 * * *, 5 4 * * 1",
    });
    const types = parseWorkflow("on:\n  issues:\n    types: [opened]\njobs: {}");
    expect(types.ok && types.workflow.triggers[0]?.detail).toBe("opened");
    const none = parseWorkflow("jobs: {}");
    expect(none.ok && none.workflow.triggers).toEqual([]);
  });
  it("rejects non-mapping documents and reports YAML errors with lines", () => {
    const seq = parseWorkflow("- a\n- b");
    expect(seq.ok).toBe(false);
    const empty = parseWorkflow("");
    expect(empty.ok).toBe(false);
    const bad = parseWorkflow("name: x\njobs:\n  a:\n\truns-on: y");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.line).toBe(4);
  });
  it("tolerates odd job shapes", () => {
    const r = parseWorkflow(
      "on: push\njobs:\n  weird: just a string\n  nosteps:\n    runs-on: x\n  badsteps:\n    steps: notalist\n  self:\n    needs: self\n",
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.workflow.jobs.map((j) => [j.id, j.steps.length])).toEqual([
      ["weird", 0],
      ["nosteps", 0],
      ["badsteps", 0],
      ["self", 0],
    ]);
    expect(r.workflow.problems.some((p) => p.includes("cycle"))).toBe(true);
  });
  it("summarises matrices: dims, include-only and expressions", () => {
    const r = parseWorkflow(
      "on: push\njobs:\n  a:\n    strategy:\n      matrix:\n        os: [x, y]\n        node: [1, 2, 3]\n        include:\n          - os: z\n  b:\n    strategy:\n      matrix:\n        include:\n          - k: v\n  c:\n    strategy:\n      matrix: " +
        GH_EXPR +
        "\n",
    );
    expect(r.ok && r.workflow.jobs.map((j) => j.matrix)).toEqual([
      "os: 2 × node: 3",
      "matrix",
      GH_EXPR,
    ]);
  });
  it("resolves anchors and aliases", () => {
    const r = parseWorkflow(
      "on: push\nx: &steps\n  - run: echo hi\njobs:\n  a:\n    steps: *steps\n",
    );
    expect(r.ok && r.workflow.jobs[0]?.steps.map((s) => s.label)).toEqual(["echo hi"]);
  });
  it("labels steps: name, then uses, then first non-empty run line", () => {
    const r = parseWorkflow(
      "on: push\njobs:\n  a:\n    steps:\n      - run: |\n\n          second\n      - {}\n      - name: N\n        uses: x@1\n        if: always()\n",
    );
    expect(r.ok && r.workflow.jobs[0]?.steps.map((s) => [s.label, s.kind, s.cond])).toEqual([
      ["second", "run", null],
      ["step", "other", null],
      ["N", "uses", "always()"],
    ]);
  });
  it("lays out diamonds by longest path", () => {
    const j = (id: string, needs: string[]) => ({
      id,
      name: id,
      needs,
      runsOn: "",
      cond: null,
      matrix: null,
      services: [],
      uses: null,
      steps: [],
      line: 1,
    });
    const { columns, problems } = layout([
      j("d", ["b", "c"]),
      j("b", ["a"]),
      j("c", ["b"]),
      j("a", []),
    ]);
    expect(columns.map((c) => c.map((x) => x.id))).toEqual([["a"], ["b"], ["c"], ["d"]]);
    expect(problems).toEqual([]);
  });
});

// ---------- parseFor ----------

describe("parseFor", () => {
  it("refuses huge documents instead of parsing them", () => {
    const big = "a".repeat(5_000_001);
    expect(parseFor("markdown", big).kind).toBe("tooLarge");
    expect(parseFor("json", "a".repeat(5_000_000)).kind).toBe("json");
  });
  it("passes SVG text through untouched", () => {
    expect(parseFor("svg", "<svg/>")).toEqual({ kind: "svg", text: "<svg/>" });
  });
});

import { describe, expect, it } from "vitest";
import { parseCsv, sniffDelimiter, sortRows } from "./csv";
import { parseDockerfile } from "./dockerfile";
import { envExample, isSecretKey, parseEnv } from "./env";
import { previewDoc } from "./html";
import { jsonPath, parseJson, stringify } from "./json";
import { viewerFor } from "./kinds";
import { parseMarkdown } from "./markdown";
import { parseWorkflow } from "./workflow";

describe("viewerFor", () => {
  it("picks viewers by path", () => {
    expect(viewerFor("README.md")).toBe("markdown");
    expect(viewerFor("a/tsconfig.json")).toBe("json");
    expect(viewerFor(".github/workflows/ci.yml")).toBe("workflow");
    expect(viewerFor("ci.yml")).toBeNull();
    expect(viewerFor("server/Dockerfile")).toBe("dockerfile");
    expect(viewerFor("Dockerfile.dev")).toBe("dockerfile");
    expect(viewerFor("api.Dockerfile")).toBe("dockerfile");
    expect(viewerFor(".env")).toBe("env");
    expect(viewerFor("server/.env.local")).toBe("env");
    expect(viewerFor("logo.svg")).toBe("svg");
    expect(viewerFor("data/users.csv")).toBe("csv");
    expect(viewerFor("export.TSV")).toBe("csv");
    expect(viewerFor("site/index.html")).toBe("html");
    expect(viewerFor("old.htm")).toBe("html");
    expect(viewerFor("main.ts")).toBeNull();
  });
});

describe("json", () => {
  it("parses with lines and keeps numbers exact", () => {
    const p = parseJson('{\n  "a": 12345678901234567890,\n  "b": [true, null, "x\\n"]\n}');
    expect(p.error).toBeNull();
    expect(p.jsonc).toBe(false);
    expect(p.count).toBe(5);
    expect(p.root?.type).toBe("object");
    if (p.root?.type !== "object") return;
    expect(p.root.entries[1]?.keyLine).toBe(3);
    expect(stringify(p.root, 0)).toBe('{"a":12345678901234567890,"b":[true,null,"x\\n"]}');
  });
  it("accepts comments and trailing commas as JSONC", () => {
    const p = parseJson('// c\n{ "b": 1, /* x */ "a": [1,], }');
    expect(p.error).toBeNull();
    expect(p.jsonc).toBe(true);
    expect(p.root && stringify(p.root, 2, true)).toBe('{\n  "a": [\n    1\n  ],\n  "b": 1\n}');
  });
  it("reports where it fails", () => {
    const p = parseJson('{\n  "a": 1\n  "b": 2\n}');
    expect(p.error).toBe("Unexpected '\"', expected ',' or '}' at line 3, column 3");
    expect(p.errorLine).toBe(3);
    expect(parseJson("").error).toMatch(/end of input/);
    expect(parseJson('{"a": tru}').error).toMatch(/Unexpected 't'/);
  });
  it("builds paths", () => {
    expect(jsonPath(["a", 0, "odd key", "b_1"])).toBe('$.a[0]["odd key"].b_1');
  });
});

describe("dockerfile", () => {
  it("finds stages, facts and hints", () => {
    const d = parseDockerfile(
      [
        "# syntax=docker/dockerfile:1",
        "FROM --platform=$BUILDPLATFORM node:20-alpine AS deps",
        "WORKDIR /app",
        "RUN npm ci \\",
        "  # comment inside",
        "  --omit=dev",
        "FROM deps AS build",
        "RUN npm run build",
        "FROM gcr.io/distroless/nodejs20@sha256:abc",
        "COPY --from=build /app/dist ./dist",
        "EXPOSE 3000 9229",
        'CMD ["dist/server.js"]',
      ].join("\n"),
    );
    expect(d.stages.map((s) => s.name)).toEqual(["deps", "build", "stage 3"]);
    expect(d.stages[0]?.platform).toBe("$BUILDPLATFORM");
    expect(d.stages[0]?.rows[1]).toEqual({ ins: "RUN", arg: "npm ci --omit=dev", line: 4 });
    expect(d.instructions).toBe(9);
    expect(d.exposes).toEqual(["3000", "9229"]);
    expect(d.runs).toBe("dist/server.js");
    expect(d.hints.map((h) => h.line)).toEqual([2]);
  });
  it("warns about root and latest", () => {
    const d = parseDockerfile("from ubuntu\nrun apt-get update");
    expect(d.stages[0]?.rows[0]?.ins).toBe("RUN");
    expect(d.hints.map((h) => h.text)).toEqual([
      "ubuntu has no fixed tag, so builds change whenever the image is updated.",
      "The final stage has no USER, so the container runs as root.",
    ]);
  });
});

describe("env", () => {
  it("parses keys, comments, quotes", () => {
    const v = parseEnv(
      '# Port to listen on\nPORT=3000\n\nexport API_KEY="a b\\"c"\nEMPTY=\nNOTE=hi # trailing\nMULTI="1\n2"\nbad line',
    );
    expect(v.map((x) => [x.key, x.value, x.line])).toEqual([
      ["PORT", "3000", 2],
      ["API_KEY", 'a b"c', 4],
      ["EMPTY", "", 5],
      ["NOTE", "hi", 6],
      ["MULTI", "1\n2", 7],
    ]);
    expect(v[0]?.description).toBe("Port to listen on");
    expect(v[1]?.exported).toBe(true);
    expect(isSecretKey("API_KEY")).toBe(true);
    expect(isSecretKey("PORT")).toBe(false);
    expect(envExample(v.slice(0, 2))).toBe("# Port to listen on\nPORT=\n\nAPI_KEY=\n");
  });
});

describe("workflow", () => {
  it("lays out jobs by needs", () => {
    const r = parseWorkflow(
      [
        "name: CI",
        "on:",
        "  push:",
        "    branches: [main]",
        "  workflow_dispatch:",
        "jobs:",
        "  lint:",
        "    runs-on: ubuntu-latest",
        "    steps:",
        "      - uses: actions/checkout@v4",
        "      - run: |",
        "          npm ci",
        "          npm run lint",
        "  test:",
        "    strategy:",
        "      matrix:",
        "        node: [18, 20, 22]",
        "    runs-on: ubuntu-latest",
        "    services:",
        "      redis:",
        "        image: redis",
        "    steps:",
        "      - name: Test",
        "        run: npm test",
        "  deploy:",
        "    needs: [lint, test]",
        "    if: github.ref == 'refs/heads/main'",
        "    uses: ./.github/workflows/deploy.yml",
      ].join("\n"),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const w = r.workflow;
    expect(w.name).toBe("CI");
    expect(w.triggers.map((t) => [t.event, t.detail])).toEqual([
      ["push", "main"],
      ["workflow_dispatch", ""],
    ]);
    expect(w.columns.map((c) => c.map((j) => j.id))).toEqual([["lint", "test"], ["deploy"]]);
    const [lint, test] = w.jobs;
    expect(lint?.steps.map((s) => [s.label, s.kind, s.line])).toEqual([
      ["actions/checkout@v4", "uses", 10],
      ["npm ci", "run", 11],
    ]);
    expect(test?.matrix).toBe("node: 3");
    expect(test?.services).toEqual(["redis"]);
    expect(w.jobs[2]?.cond).toBe("github.ref == 'refs/heads/main'");
    expect(w.jobs[2]?.line).toBe(25);
  });
  it("reports YAML errors and bad needs", () => {
    const bad = parseWorkflow("jobs:\n  a: [\n");
    expect(bad.ok).toBe(false);
    const r = parseWorkflow(
      "on: push\njobs:\n  a:\n    needs: b\n  b:\n    needs: a\n  c:\n    needs: zz\n",
    );
    expect(r.ok && r.workflow.problems.length).toBe(2);
    expect(r.ok && r.workflow.triggers[0]?.event).toBe("push");
  });
});

describe("markdown", () => {
  it("builds blocks", () => {
    const d = parseMarkdown(
      [
        "# Hi *there*",
        "",
        "> quote line",
        "> more `code`",
        "",
        "- [x] done **b**",
        "- two",
        "  cont",
        "",
        "| a | b |",
        "|:--|--:|",
        '| [l](u "t") | ![i](p.png) |',
        "",
        "See <kbd>K</kbd> https://x.y and [ref][r] ~~del~~ a\\*b &amp;",
        "",
        "[r]: http://r.com",
        "",
        "```ts",
        "let x",
        "```",
        "",
        "## Hi there",
      ].join("\n"),
    );
    const [h, q, list, table, p, code, h2] = d.blocks;
    expect(h).toMatchObject({ t: "heading", level: 1, id: "hi-there", line: 1 });
    expect(q).toMatchObject({
      t: "quote",
      blocks: [
        {
          t: "p",
          c: [
            { t: "text", s: "quote line\nmore " },
            { t: "code", s: "code" },
          ],
        },
      ],
    });
    expect(list).toMatchObject({
      t: "list",
      ordered: false,
      items: [
        { task: true, blocks: [{ t: "p", c: [{ t: "text", s: "done " }, { t: "strong" }] }] },
        { task: null, blocks: [{ t: "p", c: [{ t: "text", s: "two\ncont" }] }] },
      ],
    });
    expect(table).toMatchObject({
      t: "table",
      align: ["left", "right"],
      head: [[{ t: "text", s: "a" }], [{ t: "text", s: "b" }]],
      rows: [[[{ t: "link", href: "u", title: "t" }], [{ t: "img", src: "p.png", alt: "i" }]]],
    });
    expect(p?.t === "p" && p.c.map((x) => x.t)).toEqual([
      "text",
      "tag",
      "text",
      "tag",
      "text",
      "link",
      "text",
      "link",
      "text",
      "del",
      "text",
    ]);
    expect(p?.t === "p" && p.c.at(-1)).toEqual({ t: "text", s: " a*b &" });
    expect(p?.t === "p" && p.c[7]).toMatchObject({ t: "link", href: "http://r.com" });
    expect(code).toEqual({ t: "code", lang: "ts", code: "let x", line: 18 });
    expect(h2).toMatchObject({ id: "hi-there-1" });
  });
});

import { lineFragment, resolveProjectPath } from "./common";

describe("links", () => {
  it("resolves relative to the file", () => {
    expect(resolveProjectPath("docs/a/README.md", "../b.md#x")).toBe("docs/b.md");
    expect(resolveProjectPath("docs/README.md", "./img/a%20b.png")).toBe("docs/img/a b.png");
    expect(resolveProjectPath("docs/README.md", "/src/x.ts")).toBe("src/x.ts");
    expect(resolveProjectPath("README.md", "../../etc/passwd")).toBeNull();
    expect(lineFragment("src/x.ts#L12-L20")).toBe(12);
  });
});

describe("csv", () => {
  it("parses quotes, escaped quotes, multi-line fields and CRLF", () => {
    const t = parseCsv('name,note\r\n"Smith, J","said ""hi"""\r\nAna,"two\nlines"\r\n\r\nBo,x\r\n');
    expect(t.header).toEqual(["name", "note"]);
    expect(t.rows).toEqual([
      ["Smith, J", 'said "hi"'],
      ["Ana", "two\nlines"],
      ["Bo", "x"],
    ]);
    expect(t.lines).toEqual([2, 3, 6]);
    expect(t.ragged).toBe(0);
    expect(t.unterminated).toBe(false);
  });
  it("counts uneven rows and open quotes", () => {
    const t = parseCsv('a,b,c\n1,2\n1,2,3,4\n"open');
    expect(t.columns).toBe(4);
    expect(t.ragged).toBe(3);
    expect(t.unterminated).toBe(true);
  });
  it("skips a BOM and handles no trailing newline", () => {
    expect(parseCsv("\uFEFFa,b\n1,2").header).toEqual(["a", "b"]);
    expect(parseCsv("a,b\n1,2").rows).toEqual([["1", "2"]]);
    expect(parseCsv("").header).toEqual([]);
  });
  it("sniffs the delimiter", () => {
    expect(sniffDelimiter("a,b", "x.tsv")).toBe("\t");
    expect(sniffDelimiter("a;b;c\n1;2;3\n4,5;6;7")).toBe(";");
    expect(sniffDelimiter("a\tb\n1\t2")).toBe("\t");
    expect(sniffDelimiter("single column")).toBe(",");
  });
  it("sorts numbers numerically, blanks last", () => {
    const rows = [["10"], ["9"], [""], ["1,200"], ["-3"]];
    expect(sortRows(rows, 0, 1)).toEqual([4, 1, 0, 3, 2]);
    expect(sortRows(rows, 0, -1)).toEqual([3, 0, 1, 4, 2]);
  });
});

describe("html", () => {
  it("puts the CSP after the doctype", () => {
    const d = previewDoc("<!DOCTYPE html><html><body>x</body></html>");
    expect(d.startsWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(previewDoc("<p>x</p>").startsWith("<meta")).toBe(true);
    expect(previewDoc("<p>x</p>")).toContain("default-src 'none'");
  });
});

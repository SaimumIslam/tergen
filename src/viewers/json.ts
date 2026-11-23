/**
 * A small JSON / JSONC parser that keeps source positions, so the tree can
 * jump to a value's line and Format / Minify / Sort keys can write numbers
 * back exactly as typed (JSON.parse would round big integers).
 */

export type JsonNode =
  | { type: "object"; line: number; entries: { key: string; keyLine: number; value: JsonNode }[] }
  | { type: "array"; line: number; items: JsonNode[] }
  | { type: "string"; line: number; value: string }
  | { type: "number"; line: number; raw: string }
  | { type: "boolean"; line: number; value: boolean }
  | { type: "null"; line: number };

export interface JsonParse {
  root: JsonNode | null;
  /** "Unexpected ',' at line 3, column 5". */
  error: string | null;
  errorLine: number | null;
  /** The text has comments or trailing commas (JSONC, e.g. tsconfig.json). */
  jsonc: boolean;
  /** Keys plus array items, for the status line. */
  count: number;
}

class ParseError extends Error {
  constructor(
    message: string,
    readonly line: number,
  ) {
    super(message);
  }
}

export function parseJson(text: string): JsonParse {
  let pos = 0;
  let line = 1;
  let lineStart = 0;
  let jsonc = false;
  let count = 0;

  const fail = (what: string): never => {
    const col = pos - lineStart + 1;
    throw new ParseError(`${what} at line ${line}, column ${col}`, line);
  };

  const skip = () => {
    for (;;) {
      const c = text.charCodeAt(pos);
      if (c === 10) {
        pos++;
        line++;
        lineStart = pos;
      } else if (c === 32 || c === 9 || c === 13 || c === 0xfeff) {
        pos++;
      } else if (c === 47 && text[pos + 1] === "/") {
        jsonc = true;
        while (pos < text.length && text[pos] !== "\n") pos++;
      } else if (c === 47 && text[pos + 1] === "*") {
        jsonc = true;
        const end = text.indexOf("*/", pos + 2);
        if (end < 0) fail("Unclosed comment");
        for (let i = pos; i < end; i++) {
          if (text[i] === "\n") {
            line++;
            lineStart = i + 1;
          }
        }
        pos = end + 2;
      } else return;
    }
  };

  const describe = () => {
    if (pos >= text.length) return "Unexpected end of input";
    return `Unexpected '${text[pos]}'`;
  };

  const string = (): string => {
    const start = pos;
    pos++; // opening quote
    let out = "";
    let chunk = pos;
    for (;;) {
      if (pos >= text.length) {
        pos = start;
        fail("Unclosed string");
      }
      const c = text[pos];
      if (c === '"') {
        out += text.slice(chunk, pos);
        pos++;
        return out;
      }
      if (c === "\n") fail("Line break in string");
      if (c === "\\") {
        out += text.slice(chunk, pos);
        const e = text[pos + 1];
        const map: Record<string, string> = {
          '"': '"',
          "\\": "\\",
          "/": "/",
          b: "\b",
          f: "\f",
          n: "\n",
          r: "\r",
          t: "\t",
        };
        if (e === "u") {
          const hex = text.slice(pos + 2, pos + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("Bad \\u escape");
          out += String.fromCharCode(Number.parseInt(hex, 16));
          pos += 6;
        } else if (e !== undefined && map[e] !== undefined) {
          out += map[e];
          pos += 2;
        } else {
          pos++;
          fail("Bad escape");
        }
        chunk = pos;
        continue;
      }
      pos++;
    }
  };

  const value = (depth: number): JsonNode => {
    if (depth > 512) fail("Nested too deeply");
    skip();
    const at = line;
    const c = text[pos];
    if (c === "{") {
      pos++;
      const entries: { key: string; keyLine: number; value: JsonNode }[] = [];
      skip();
      if (text[pos] === "}") {
        pos++;
        return { type: "object", line: at, entries };
      }
      for (;;) {
        skip();
        if (text[pos] === "}" && entries.length) {
          jsonc = true; // trailing comma
          pos++;
          return { type: "object", line: at, entries };
        }
        if (text[pos] !== '"') fail(`${describe()}, expected a "key"`);
        const keyLine = line;
        const key = string();
        skip();
        if (text[pos] !== ":") fail(`${describe()}, expected ':'`);
        pos++;
        const v = value(depth + 1);
        entries.push({ key, keyLine, value: v });
        count++;
        skip();
        if (text[pos] === ",") {
          pos++;
          continue;
        }
        if (text[pos] === "}") {
          pos++;
          return { type: "object", line: at, entries };
        }
        fail(`${describe()}, expected ',' or '}'`);
      }
    }
    if (c === "[") {
      pos++;
      const items: JsonNode[] = [];
      skip();
      if (text[pos] === "]") {
        pos++;
        return { type: "array", line: at, items };
      }
      for (;;) {
        skip();
        if (text[pos] === "]" && items.length) {
          jsonc = true;
          pos++;
          return { type: "array", line: at, items };
        }
        items.push(value(depth + 1));
        count++;
        skip();
        if (text[pos] === ",") {
          pos++;
          continue;
        }
        if (text[pos] === "]") {
          pos++;
          return { type: "array", line: at, items };
        }
        fail(`${describe()}, expected ',' or ']'`);
      }
    }
    if (c === '"') return { type: "string", line: at, value: string() };
    const num = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(pos, pos + 400));
    if (num && (c === "-" || (c !== undefined && c >= "0" && c <= "9"))) {
      pos += num[0].length;
      return { type: "number", line: at, raw: num[0] };
    }
    for (const [word, node] of [
      ["true", { type: "boolean", line: at, value: true }],
      ["false", { type: "boolean", line: at, value: false }],
      ["null", { type: "null", line: at }],
    ] as const) {
      if (text.startsWith(word, pos)) {
        pos += word.length;
        return node;
      }
    }
    return fail(describe());
  };

  try {
    const root = value(0);
    skip();
    if (pos < text.length) fail(`${describe()} after the value`);
    return { root, error: null, errorLine: null, jsonc, count };
  } catch (e) {
    if (e instanceof ParseError)
      return { root: null, error: e.message, errorLine: e.line, jsonc, count: 0 };
    throw e;
  }
}

const quote = (s: string) => JSON.stringify(s);

/** Serialize back, keeping numbers as written. `indent` 0 = minified. */
export function stringify(node: JsonNode, indent: number, sortKeys = false): string {
  const pad = (d: number) => (indent ? `\n${" ".repeat(indent * d)}` : "");
  const sep = indent ? ": " : ":";
  const go = (n: JsonNode, d: number): string => {
    switch (n.type) {
      case "object": {
        if (!n.entries.length) return "{}";
        const list = sortKeys
          ? [...n.entries].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
          : n.entries;
        return `{${list.map((e) => `${pad(d + 1)}${quote(e.key)}${sep}${go(e.value, d + 1)}`).join(",")}${pad(d)}}`;
      }
      case "array":
        if (!n.items.length) return "[]";
        return `[${n.items.map((v) => `${pad(d + 1)}${go(v, d + 1)}`).join(",")}${pad(d)}]`;
      case "string":
        return quote(n.value);
      case "number":
        return n.raw;
      case "boolean":
        return String(n.value);
      case "null":
        return "null";
    }
  };
  return go(node, 0);
}

/** `$.a.b[0]["odd key"]` for a path of keys and indexes. */
export function jsonPath(parts: (string | number)[]): string {
  let out = "$";
  for (const p of parts) {
    if (typeof p === "number") out += `[${p}]`;
    else if (/^[A-Za-z_$][\w$]*$/.test(p)) out += `.${p}`;
    else out += `[${quote(p)}]`;
  }
  return out;
}

/** Indentation a file uses (2 when it can't tell), for Format. */
export function detectJsonIndent(text: string): number {
  const m = /\n( +)\S/.exec(text);
  const n = m?.[1]?.length ?? 2;
  return n >= 1 && n <= 8 ? n : 2;
}

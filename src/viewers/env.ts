/** `.env` files → variables, for the Variables view. */

export interface EnvVar {
  key: string;
  value: string;
  /** Comment lines right above it. */
  description: string;
  line: number;
  exported: boolean;
}

/** Key names whose values are masked until revealed. */
const SECRET =
  /SECRET|TOKEN|PASSWORD|PASSWD|PASS$|PWD$|KEY|DSN|CREDENTIAL|PRIVATE|AUTH|SESSION|COOKIE|DATABASE_URL|_URI$|CONN/i;

export const isSecretKey = (key: string): boolean => SECRET.test(key);

export function parseEnv(text: string): EnvVar[] {
  const lines = text.split(/\r?\n/);
  const out: EnvVar[] = [];
  let desc: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? "";
    const t = raw.trim();
    if (!t) {
      desc = [];
      continue;
    }
    if (t.startsWith("#")) {
      desc.push(t.replace(/^#+\s?/, ""));
      continue;
    }
    const m = /^(export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*)$/.exec(t);
    if (!m) {
      desc = [];
      continue;
    }
    let value = m[3] ?? "";
    const start = i;
    const q = value[0];
    if (q === '"' || q === "'" || q === "`") {
      // Quoted values may span lines.
      let body = value.slice(1);
      let end = findClose(body, q);
      while (end < 0 && i + 1 < lines.length) {
        i++;
        body += `\n${lines[i] ?? ""}`;
        end = findClose(body, q);
      }
      value = end < 0 ? body : body.slice(0, end);
      if (q === '"') value = value.replace(/\\n/g, "\n").replace(/\\(["\\])/g, "$1");
    } else {
      value = value.replace(/\s+#.*$/, "").trim();
    }
    out.push({
      key: m[2] ?? "",
      value,
      description: desc.join(" "),
      line: start + 1,
      exported: !!m[1],
    });
    desc = [];
  }
  return out;
}

function findClose(s: string, q: string): number {
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\" && q === '"') {
      i++;
      continue;
    }
    if (s[i] === q) return i;
  }
  return -1;
}

/** The same keys with empty values and their comments, for a `.env.example`. */
export function envExample(vars: EnvVar[]): string {
  return `${vars
    .map((v) => `${v.description ? `# ${v.description}\n` : ""}${v.key}=`)
    .join("\n\n")}\n`;
}

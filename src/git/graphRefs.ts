/** Ref decorations ("HEAD -> main", "origin/main", "tag: v1") as graph badges. */

export interface Badge {
  label: string;
  kind: "head" | "branch" | "remote" | "tag";
  /** Local branch whose upstream sits on the same commit. */
  synced?: boolean;
}

/** "HEAD -> main", "origin/main", "tag: v1" → badges; a local branch absorbs its remote twin. */
export function badges(refs: string[]): Badge[] {
  const out: Badge[] = [];
  const remotes = new Set(refs.filter((r) => r.includes("/") && !r.startsWith("tag: ")));
  for (const r of refs) {
    if (r === "HEAD" || r.endsWith("/HEAD")) continue;
    if (r.startsWith("tag: ")) out.push({ label: r.slice(5), kind: "tag" });
    else if (r.startsWith("HEAD -> ")) {
      const b = r.slice(8);
      out.push({ label: b, kind: "head", synced: remotes.has(`origin/${b}`) });
    } else if (remotes.has(r)) {
      const local = r.slice(r.indexOf("/") + 1);
      if (!refs.includes(local) && !refs.includes(`HEAD -> ${local}`))
        out.push({ label: r, kind: "remote" });
    } else {
      out.push({ label: r, kind: "branch", synced: remotes.has(`origin/${r}`) });
    }
  }
  return out;
}

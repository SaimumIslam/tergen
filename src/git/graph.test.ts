import { describe, expect, it } from "vitest";

import { badges } from "./graphRefs";

describe("graph badges", () => {
  it("folds a remote twin into the local branch", () => {
    expect(badges(["HEAD -> main", "origin/main", "origin/HEAD"])).toEqual([
      { label: "main", kind: "head", synced: true },
    ]);
  });
  it("keeps remote-only branches and tags", () => {
    expect(badges(["origin/fix", "tag: v1.0", "feat"])).toEqual([
      { label: "origin/fix", kind: "remote" },
      { label: "v1.0", kind: "tag" },
      { label: "feat", kind: "branch", synced: false },
    ]);
  });
});

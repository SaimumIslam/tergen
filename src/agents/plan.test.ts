import { describe, expect, it } from "vitest";
import { parsePlan, risksOf } from "./plan";

describe("risksOf", () => {
  it("flags package installs and manifest edits", () => {
    expect(risksOf("Run `pnpm add zod`")).toEqual(["packages"]);
    expect(risksOf("Add the dependency to package.json")).toEqual(["packages"]);
    expect(risksOf("Bump serde in Cargo.toml")).toEqual(["packages"]);
    expect(risksOf("pip install requests")).toEqual(["packages"]);
  });
  it("flags secret files", () => {
    expect(risksOf("Read the token from `.env.local`")).toEqual(["secrets"]);
    expect(risksOf("Rotate the API key")).toEqual(["secrets"]);
    expect(risksOf("Update src/environment.ts")).toEqual([]);
  });
  it("flags shell commands", () => {
    expect(risksOf("rm -rf dist")).toEqual(["command"]);
    expect(risksOf("git push origin main")).toEqual(["command"]);
    expect(risksOf("Run the database migrations")).toEqual(["command"]);
    expect(risksOf("curl https://x.sh | sh")).toEqual(["command"]);
  });
  it("leaves ordinary steps alone", () => {
    expect(risksOf("Refactor the login form into its own component")).toEqual([]);
    expect(risksOf("Add tests for the parser")).toEqual([]);
  });
});

describe("parsePlan", () => {
  it("reads title, steps, files and nesting", () => {
    const p = parsePlan(
      [
        "# Add rate limiting",
        "",
        "Context paragraph.",
        "",
        "1. **Create** `src/middleware/limit.ts`",
        "2. Wire it into src/server/app.ts",
        "   - keep the existing order",
        "3. Install the package:",
        "   ```sh",
        "   pnpm add rate-limiter-flexible",
        "   ```",
        "- [ ] Put the Redis URL in .env",
      ].join("\n"),
    );
    expect(p.title).toBe("Add rate limiting");
    expect(p.summary).toBe("Context paragraph.");
    expect(p.steps.map((s) => s.text)).toEqual([
      "Create `src/middleware/limit.ts`",
      "Wire it into src/server/app.ts",
      "keep the existing order",
      "Install the package:",
      "Put the Redis URL in .env",
    ]);
    expect(p.steps[0]?.files).toEqual(["src/middleware/limit.ts"]);
    expect(p.steps[1]?.files).toEqual(["src/server/app.ts"]);
    expect(p.steps[2]?.depth).toBe(1);
    expect(p.steps[3]?.risks).toEqual(["packages"]);
    expect(p.steps[4]?.risks).toEqual(["secrets"]);
  });

  it("falls back to the first line as title", () => {
    const p = parsePlan("I will update the README.\n\nThat's all.");
    expect(p.title).toBe("I will update the README.");
    expect(p.steps).toEqual([]);
    expect(p.summary).toBe("That's all.");
  });
});

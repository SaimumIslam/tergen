import { describe, expect, it } from "vitest";
import { allLanguages, languageFor } from "./languages";

describe("languageFor", () => {
  it("maps extensions and names", () => {
    expect(languageFor("src/App.tsx")?.name).toBe("TypeScript JSX");
    expect(languageFor("Cargo.toml")?.name).toBe("TOML");
    expect(languageFor("a/b/.zshrc")?.name).toBe("Shell");
    expect(languageFor("main.kt")?.name).toBe("Kotlin");
    expect(languageFor("x.unknown")).toBeNull();
  });
  it("maps config and tooling files", () => {
    expect(languageFor("Dockerfile")?.name).toBe("Dockerfile");
    expect(languageFor("Dockerfile.dev")?.name).toBe("Dockerfile");
    expect(languageFor("docker-compose.prod.yml")?.name).toBe("Docker Compose");
    expect(languageFor(".env.local")?.name).toBe("Env");
    expect(languageFor("fix.patch")?.name).toBe("Diff");
    expect(languageFor(".git/COMMIT_EDITMSG")?.name).toBe("Git Commit");
    expect(languageFor(".gitignore")?.name).toBe("Git Ignore");
    expect(languageFor("go.mod")?.name).toBe("Go Mod");
    expect(languageFor("nginx.conf")?.name).toBe("Nginx");
    expect(languageFor("Makefile")?.name).toBe("Makefile");
  });
  it("loads every grammar", async () => {
    for (const l of allLanguages()) await expect(l.load()).resolves.toBeDefined();
  });
  it("uses the shebang for extensionless scripts", () => {
    expect(languageFor("bin/run", "#!/usr/bin/env bash")?.name).toBe("Shell");
    expect(languageFor("bin/tool", "#!/usr/bin/env python3")?.name).toBe("Python");
  });
});

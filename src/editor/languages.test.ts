import { describe, expect, it } from "vitest";
import { languageFor } from "./languages";

describe("languageFor", () => {
  it("maps extensions and names", () => {
    expect(languageFor("src/App.tsx")?.name).toBe("TypeScript JSX");
    expect(languageFor("Cargo.toml")?.name).toBe("TOML");
    expect(languageFor("a/b/.zshrc")?.name).toBe("Shell");
    expect(languageFor("main.kt")?.name).toBe("Kotlin");
    expect(languageFor("x.unknown")).toBeNull();
  });
  it("uses the shebang for extensionless scripts", () => {
    expect(languageFor("bin/run", "#!/usr/bin/env bash")?.name).toBe("Shell");
    expect(languageFor("bin/tool", "#!/usr/bin/env python3")?.name).toBe("Python");
  });
});

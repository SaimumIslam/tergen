import { describe, expect, it } from "vitest";
import raw from "./catppuccin/icons.json";
import { fileIconName, folderIconName, type IconData } from "./icons";

const data = raw as IconData;

describe("file icons", () => {
  it("matches names, then the longest extension", () => {
    expect(fileIconName(data, "main.ts")).toBe("typescript");
    expect(fileIconName(data, "types.d.ts")).toBe("typescript-def");
    expect(fileIconName(data, "App.tsx")).toBe("typescript-react");
    expect(fileIconName(data, "tsconfig.json")).toBe("typescript-config");
    expect(fileIconName(data, "notes.unknownext")).toBe("_file");
  });
  it("uses special folders and their open variant", () => {
    expect(folderIconName(data, "src", false)).toBe(data.folders.src);
    expect(folderIconName(data, "src", true)).toBe(`${data.folders.src}_open`);
    expect(folderIconName(data, "whatever", true)).toBe("_folder_open");
  });
  it("has every icon in both flavors", () => {
    expect(Object.keys(data.light).sort()).toEqual(Object.keys(data.dark).sort());
  });
});

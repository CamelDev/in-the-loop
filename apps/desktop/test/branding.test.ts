import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const DESKTOP_ROOT = join(import.meta.dir, "..");
const BUILD_DIR = join(DESKTOP_ROOT, "build");
const RESOURCES_DIR = join(DESKTOP_ROOT, "resources");
const PUBLIC_DIR = join(DESKTOP_ROOT, "src", "renderer", "public");
const ASSETS_DIR = join(DESKTOP_ROOT, "src", "renderer", "src", "assets");

describe("InTheLoop branding and icon assets", () => {
  test("electron-builder.yml configures InTheLoop product name, appId, and icons", () => {
    const yml = readFileSync(join(DESKTOP_ROOT, "electron-builder.yml"), "utf8");
    expect(yml).toContain("appId: com.intheloop.desktop");
    expect(yml).toContain("productName: InTheLoop");
    expect(yml).toContain("executableName: intheloop");
    expect(yml).toContain("icon: build/icon.ico");
    expect(yml).toContain("icon: build/icon.icns");
    expect(yml).toContain("icon: build/icon.png");
    expect(yml).toContain("- resources/**/*");
    expect(yml).toContain("- resources/icon.png");
  });

  test("source JPG and generated PNG, ICO, and ICNS icon assets exist and have valid headers", () => {
    const files = [
      join(BUILD_DIR, "icon-source.jpg"),
      join(BUILD_DIR, "icon.png"),
      join(BUILD_DIR, "icon.ico"),
      join(BUILD_DIR, "icon.icns"),
      join(RESOURCES_DIR, "icon.png"),
      join(PUBLIC_DIR, "icon.png"),
      join(ASSETS_DIR, "brand-icon.png"),
    ];
    for (const file of files) {
      expect(existsSync(file)).toBe(true);
    }

    const jpgBuf = readFileSync(join(BUILD_DIR, "icon-source.jpg"));
    expect(jpgBuf[0]).toBe(0xff);
    expect(jpgBuf[1]).toBe(0xd8);
    expect(jpgBuf[2]).toBe(0xff);

    const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    for (const pngPath of [
      join(BUILD_DIR, "icon.png"),
      join(RESOURCES_DIR, "icon.png"),
      join(PUBLIC_DIR, "icon.png"),
      join(ASSETS_DIR, "brand-icon.png"),
    ]) {
      const buf = readFileSync(pngPath);
      expect(buf.subarray(0, 8).equals(pngMagic)).toBe(true);
    }

    const icoBuf = readFileSync(join(BUILD_DIR, "icon.ico"));
    expect(icoBuf.readUInt16LE(0)).toBe(0);
    expect(icoBuf.readUInt16LE(2)).toBe(1);
    expect(icoBuf.readUInt16LE(4)).toBeGreaterThanOrEqual(7);

    const icnsBuf = readFileSync(join(BUILD_DIR, "icon.icns"));
    expect(icnsBuf.subarray(0, 4).toString("ascii")).toBe("icns");
    expect(icnsBuf.readUInt32BE(4)).toBe(icnsBuf.length);
  });
});

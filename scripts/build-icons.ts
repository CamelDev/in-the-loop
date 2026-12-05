import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const BUILD_DIR = join(ROOT, "apps", "desktop", "build");
const RESOURCES_DIR = join(ROOT, "apps", "desktop", "resources");
const PUBLIC_DIR = join(ROOT, "apps", "desktop", "src", "renderer", "public");
const ASSETS_DIR = join(ROOT, "apps", "desktop", "src", "renderer", "src", "assets");
const SOURCE_JPG_PATH = join(BUILD_DIR, "icon-source.jpg");

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256] as const;

const ICNS_CHUNKS: ReadonlyArray<{ osType: string; size: number }> = [
  { osType: "icp4", size: 16 },
  { osType: "icp5", size: 32 },
  { osType: "icp6", size: 64 },
  { osType: "ic07", size: 128 },
  { osType: "ic08", size: 256 },
  { osType: "ic09", size: 512 },
  { osType: "ic10", size: 1024 },
  { osType: "ic11", size: 32 },
  { osType: "ic12", size: 64 },
  { osType: "ic13", size: 256 },
  { osType: "ic14", size: 512 },
];

interface RenderManifest {
  sourceBase64: string;
  standardSizes: number[];
  macSizes: number[];
  brandSize: number;
  workDir: string;
  previewPath?: string;
}

/** Encodes an array of PNG buffers into a multi-size Windows ICO file. */
function encodeIco(entries: ReadonlyArray<{ size: number; png: Uint8Array }>): Buffer {
  const count = entries.length;
  const headerSize = 6;
  const dirEntrySize = 16;
  const tableSize = headerSize + count * dirEntrySize;
  const totalBytes = tableSize + entries.reduce((sum, entry) => sum + entry.png.length, 0);

  const out = Buffer.alloc(totalBytes);
  out.writeUInt16LE(0, 0);
  out.writeUInt16LE(1, 2);
  out.writeUInt16LE(count, 4);

  let dataOffset = tableSize;
  for (let i = 0; i < count; i++) {
    const { size, png } = entries[i];
    const dirOffset = headerSize + i * dirEntrySize;
    const dimByte = size >= 256 ? 0 : size;

    out.writeUInt8(dimByte, dirOffset);
    out.writeUInt8(dimByte, dirOffset + 1);
    out.writeUInt8(0, dirOffset + 2);
    out.writeUInt8(0, dirOffset + 3);
    out.writeUInt16LE(1, dirOffset + 4);
    out.writeUInt16LE(32, dirOffset + 6);
    out.writeUInt32LE(png.length, dirOffset + 8);
    out.writeUInt32LE(dataOffset, dirOffset + 12);

    Buffer.from(png).copy(out, dataOffset);
    dataOffset += png.length;
  }

  return out;
}

/** Encodes PNG buffers into a macOS ICNS container. */
function encodeIcns(chunks: ReadonlyArray<{ osType: string; png: Uint8Array }>): Buffer {
  const headerSize = 8;
  const bodySize = chunks.reduce((sum, chunk) => sum + 8 + chunk.png.length, 0);
  const totalSize = headerSize + bodySize;

  const out = Buffer.alloc(totalSize);
  out.write("icns", 0, 4, "ascii");
  out.writeUInt32BE(totalSize, 4);

  let offset = headerSize;
  for (const chunk of chunks) {
    const chunkLen = 8 + chunk.png.length;
    out.write(chunk.osType, offset, 4, "ascii");
    out.writeUInt32BE(chunkLen, offset + 4);
    Buffer.from(chunk.png).copy(out, offset + 8);
    offset += chunkLen;
  }

  return out;
}

const ELECTRON_RENDERER_CJS = `"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { app, BrowserWindow } = require("electron");

const manifestPath = process.argv[2];
if (!manifestPath) {
  console.error("Missing render manifest path");
  app.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

function writeDataUrl(outPath, dataUrl) {
  const base64 = dataUrl.replace(/^data:image\\/png;base64,/, "");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, Buffer.from(base64, "base64"));
}

app.whenReady()
  .then(async () => {
    const win = new BrowserWindow({
      show: false,
      width: 1024,
      height: 1024,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });

    await win.loadURL("data:text/html;charset=utf-8,<!doctype html><html><body></body></html>");

    const results = await win.webContents.executeJavaScript(\`
      (async () => {
        const img = new Image();
        img.src = "data:image/jpeg;base64,\${manifest.sourceBase64}";
        await img.decode();

        const W = img.naturalWidth || 1024;
        const H = img.naturalHeight || 1024;
        const srcCanvas = document.createElement("canvas");
        srcCanvas.width = W;
        srcCanvas.height = H;
        const sctx = srcCanvas.getContext("2d");
        sctx.drawImage(img, 0, 0, W, H);

        const data = sctx.getImageData(0, 0, W, H).data;
        const midX = Math.floor(W / 2);
        const midY = Math.floor(H / 2);
        const isIconBody = (x, y) => {
          const i = (y * W + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          // Skip neutral checkerboard/black background and soft outer glow; match the solid icon body.
          const chroma = Math.max(r, g, b) - Math.min(r, g, b);
          return chroma > 40;
        };

        let left = 0;
        while (left < midX && !isIconBody(left, midY)) left++;
        let right = W - 1;
        while (right > midX && !isIconBody(right, midY)) right--;
        let top = 0;
        while (top < midY && !isIconBody(midX, top)) top++;
        let bottom = H - 1;
        while (bottom > midY && !isIconBody(midX, bottom)) bottom--;

        const inset = 10;
        const sx = left + inset;
        const sy = top + inset;
        const sw = right - left + 1 - inset * 2;
        const sh = bottom - top + 1 - inset * 2;

        function makeMaster(targetSize, padRatio, withShadow) {
          const canvas = document.createElement("canvas");
          canvas.width = 1024;
          canvas.height = 1024;
          const ctx = canvas.getContext("2d");
          const pad = Math.round(1024 * padRatio);
          const box = 1024 - pad * 2;
          const radius = Math.round(box * 0.225);

          if (withShadow) {
            ctx.save();
            ctx.shadowColor = "rgba(0, 0, 0, 0.30)";
            ctx.shadowBlur = 20;
            ctx.shadowOffsetX = 0;
            ctx.shadowOffsetY = 12;
            ctx.beginPath();
            ctx.roundRect(pad, pad, box, box, radius);
            ctx.fillStyle = "#170750";
            ctx.fill();
            ctx.restore();
          }

          ctx.save();
          ctx.beginPath();
          ctx.roundRect(pad, pad, box, box, radius);
          ctx.clip();
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = "high";
          ctx.drawImage(srcCanvas, sx, sy, sw, sh, pad, pad, box, box);
          ctx.restore();
          return canvas;
        }

        function downscaleProgressive(master, targetSize) {
          if (targetSize >= master.width) {
            if (targetSize === master.width) return master;
            const out = document.createElement("canvas");
            out.width = targetSize;
            out.height = targetSize;
            const ctx = out.getContext("2d");
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(master, 0, 0, targetSize, targetSize);
            return out;
          }

          let cur = master;
          while (cur.width * 0.5 > targetSize) {
            const nextW = Math.max(targetSize, Math.floor(cur.width * 0.5));
            const next = document.createElement("canvas");
            next.width = nextW;
            next.height = nextW;
            const nctx = next.getContext("2d");
            nctx.imageSmoothingEnabled = true;
            nctx.imageSmoothingQuality = "high";
            nctx.drawImage(cur, 0, 0, nextW, nextW);
            cur = next;
          }

          const out = document.createElement("canvas");
          out.width = targetSize;
          out.height = targetSize;
          const octx = out.getContext("2d");
          octx.imageSmoothingEnabled = true;
          octx.imageSmoothingQuality = "high";
          octx.drawImage(cur, 0, 0, targetSize, targetSize);
          return out;
        }

        const stdMaster = makeMaster(1024, 0.02, false);
        const macMaster = makeMaster(1024, 100 / 1024, true);
        const brandMaster = makeMaster(1024, 0, false);

        const outputs = [];
        for (const size of \${JSON.stringify(manifest.standardSizes)}) {
          outputs.push({
            name: "std-" + size + ".png",
            dataUrl: downscaleProgressive(stdMaster, size).toDataURL("image/png"),
          });
        }
        for (const size of \${JSON.stringify(manifest.macSizes)}) {
          outputs.push({
            name: "mac-" + size + ".png",
            dataUrl: downscaleProgressive(macMaster, size).toDataURL("image/png"),
          });
        }
        outputs.push({
          name: "brand.png",
          dataUrl: downscaleProgressive(brandMaster, \${manifest.brandSize}).toDataURL("image/png"),
        });

        let previewDataUrl = null;
        if (\${JSON.stringify(Boolean(manifest.previewPath))}) {
          const preview = document.createElement("canvas");
          preview.width = 840;
          preview.height = 460;
          const pctx = preview.getContext("2d");
          pctx.fillStyle = "#1C1E21";
          pctx.fillRect(0, 0, 420, 460);
          pctx.fillStyle = "#F6F6F3";
          pctx.fillRect(420, 0, 420, 460);
          pctx.imageSmoothingEnabled = true;
          pctx.imageSmoothingQuality = "high";

          const sizes = [
            { size: 140, x: 24 },
            { size: 64, x: 184 },
            { size: 32, x: 270 },
            { size: 28, x: 326 },
          ];
          const rows = [
            { label: "Win / Standard", master: stdMaster, y: 42 },
            { label: "macOS HIG", master: macMaster, y: 256 },
          ];

          for (const panel of [
            { offsetX: 0, textColor: "#F6F6F3" },
            { offsetX: 420, textColor: "#1C1E21" },
          ]) {
            pctx.fillStyle = panel.textColor;
            for (const row of rows) {
              pctx.font = "600 13px system-ui, sans-serif";
              pctx.textAlign = "left";
              pctx.fillText(row.label, panel.offsetX + 24, row.y - 12);
              for (const item of sizes) {
                const dx = panel.offsetX + item.x;
                const dy = row.y + (140 - item.size);
                const scaled = downscaleProgressive(row.master, item.size);
                pctx.drawImage(scaled, dx, dy, item.size, item.size);
                pctx.font = "12px system-ui, sans-serif";
                pctx.textAlign = "center";
                pctx.fillText(item.size + "px", dx + item.size / 2, row.y + 158);
              }
            }
          }
          previewDataUrl = preview.toDataURL("image/png");
        }

        return { outputs, previewDataUrl };
      })()
    \`);

    for (const item of results.outputs) {
      writeDataUrl(path.join(manifest.workDir, item.name), item.dataUrl);
    }
    if (results.previewDataUrl && manifest.previewPath) {
      writeDataUrl(manifest.previewPath, results.previewDataUrl);
    }

    win.destroy();
    app.quit();
  })
  .catch((err) => {
    console.error(err);
    app.exit(1);
  });
`;

function main() {
  const sourceBase64 = readFileSync(SOURCE_JPG_PATH).toString("base64");
  const desktopRequire = createRequire(join(ROOT, "apps", "desktop", "package.json"));
  const electronBinary = desktopRequire("electron") as string;

  mkdirSync(BUILD_DIR, { recursive: true });
  mkdirSync(RESOURCES_DIR, { recursive: true });
  mkdirSync(PUBLIC_DIR, { recursive: true });
  mkdirSync(ASSETS_DIR, { recursive: true });

  const workDir = mkdtempSync(join(tmpdir(), "um-icons-"));
  try {
    const standardSizes = [...new Set<number>([...ICO_SIZES, 128, 256, 512])].sort((a, b) => a - b);
    const macSizes = [...new Set<number>(ICNS_CHUNKS.map((c) => c.size))].sort((a, b) => a - b);
    const previewPath = process.env["INTHELOOP_ICON_PREVIEW"];

    const manifest: RenderManifest = {
      sourceBase64,
      standardSizes,
      macSizes,
      brandSize: 128,
      workDir,
      ...(previewPath ? { previewPath } : {}),
    };

    const renderScriptPath = join(workDir, "render.cjs");
    const manifestPath = join(workDir, "manifest.json");
    writeFileSync(renderScriptPath, ELECTRON_RENDERER_CJS, "utf8");
    writeFileSync(manifestPath, JSON.stringify(manifest), "utf8");

    const result = spawnSync(electronBinary, [renderScriptPath, manifestPath], {
      stdio: "inherit",
    });
    if (result.error) {
      throw result.error;
    }
    if (result.status !== 0) {
      throw new Error(`Electron icon renderer exited with status ${result.status}`);
    }

    const standardPngs = new Map<number, Uint8Array>();
    for (const size of standardSizes) {
      standardPngs.set(size, readFileSync(join(workDir, `std-${size}.png`)));
    }

    const macPngs = new Map<number, Uint8Array>();
    for (const size of macSizes) {
      macPngs.set(size, readFileSync(join(workDir, `mac-${size}.png`)));
    }

    writeFileSync(join(BUILD_DIR, "icon.png"), standardPngs.get(512)!);
    writeFileSync(join(RESOURCES_DIR, "icon.png"), standardPngs.get(256)!);
    writeFileSync(join(PUBLIC_DIR, "icon.png"), standardPngs.get(128)!);
    writeFileSync(join(ASSETS_DIR, "brand-icon.png"), readFileSync(join(workDir, "brand.png")));

    const icoBuffer = encodeIco(
      ICO_SIZES.map((size) => ({ size, png: standardPngs.get(size)! })),
    );
    writeFileSync(join(BUILD_DIR, "icon.ico"), icoBuffer);

    const icnsBuffer = encodeIcns(
      ICNS_CHUNKS.map((chunk) => ({ osType: chunk.osType, png: macPngs.get(chunk.size)! })),
    );
    writeFileSync(join(BUILD_DIR, "icon.icns"), icnsBuffer);

    console.log("Generated Win & Mac icon assets in apps/desktop/build/, resources/, public/, and assets/");
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main();

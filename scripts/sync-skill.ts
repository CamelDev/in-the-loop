import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FILES = ["common.ts", "validate.ts", "schedule.ts", "canon.ts"] as const;
const ROOT = join(import.meta.dir, "..");
const SRC_DIR = join(ROOT, "packages", "core", "src");
const DEST_DIR = join(ROOT, "skills", "intheloop-data", "scripts");

mkdirSync(DEST_DIR, { recursive: true });

for (const file of FILES) {
  const content = readFileSync(join(SRC_DIR, file), "utf8").replace(/\r\n/g, "\n");
  writeFileSync(join(DEST_DIR, file), content, "utf8");
}

console.log(`Synced ${FILES.length} files to skills/intheloop-data/scripts/`);

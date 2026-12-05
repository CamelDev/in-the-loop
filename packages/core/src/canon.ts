// canon.ts: rewrites JSON files in canonical form (sorted keys, 2-space indent, LF, one trailing newline).
// Usage: bun canon.ts [--check] <file or folder>...
// --check only lists files that are not canonical and exits 1 if any are found.
// Imports only node: built-ins.
import { readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalJson } from "./common.ts";

export function formatText(text: string): string {
  return canonicalJson(JSON.parse(text.replace(/^\ufeff/, "")));
}

/** Returns "ok" (already canonical), "changed" (rewritten, or would be with check) or an error message. */
export function formatFile(path: string, check: boolean): "ok" | "changed" | string {
  const text = readFileSync(path, "utf8");
  let out: string;
  try { out = formatText(text); } catch (e) { return "invalid JSON: " + (e as Error).message; }
  if (out === text) return "ok";
  if (!check) {
    const tmp = path + "." + process.pid + ".tmp";
    writeFileSync(tmp, out, { encoding: "utf8", flag: "wx" });
    renameSync(tmp, path);
  }
  return "changed";
}

function collect(p: string, out: string[]) {
  const s = statSync(p);
  if (s.isDirectory()) {
    for (const n of readdirSync(p)) if (!n.startsWith(".") && n !== "node_modules") collect(join(p, n), out);
  } else if (p.endsWith(".json")) out.push(p);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const targets = args.filter((a) => a !== "--check");
  if (!targets.length) { console.error("usage: bun canon.ts [--check] <file or folder>..."); process.exit(2); }
  const files: string[] = [];
  for (const t of targets) collect(t, files);
  let changed = 0, failed = 0;
  for (const f of files) {
    const r = formatFile(f, check);
    if (r === "changed") { changed++; console.log((check ? "not canonical: " : "formatted: ") + f); }
    else if (r !== "ok") { failed++; console.log(f + ": " + r); }
  }
  console.log(files.length + " JSON files, " + changed + (check ? " not canonical" : " formatted") + ", " + failed + " invalid");
  process.exit(failed || (check && changed) ? 1 : 0);
}

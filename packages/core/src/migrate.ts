import { canonicalJson } from "./common.ts";

type Obj = Record<string, unknown>;

/** A file read from the data folder: its path relative to the root and its parsed JSON object. */
export interface MigrationFile {
  path: string;
  obj: Obj;
}

/** A file the migration wants to rewrite. */
export interface MigrationWrite {
  path: string;
  content: string;
}

const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Plans the move to "a project has no initiative": an initiative that was set on a project moves down to each of
 * its tasks and repeat-rule templates that do not already have one, so nothing drops out of its initiative, and the
 * project's own `initiative` key is removed. It never invents a project: a task with no project stays as it is and
 * is reported as a problem. It returns nothing for data that is already migrated, so it is safe to run on every open.
 */
export function planProjectMigration(files: MigrationFile[]): MigrationWrite[] {
  const projectInitiative = new Map<string, string>();
  for (const f of files) {
    if (f.path.startsWith("projects/") && typeof f.obj.initiative === "string" && typeof f.obj.slug === "string") {
      projectInitiative.set(f.obj.slug, f.obj.initiative);
    }
  }

  const writes: MigrationWrite[] = [];
  for (const f of files) {
    if (f.path.startsWith("projects/") && "initiative" in f.obj) {
      const next = { ...f.obj };
      delete next.initiative;
      writes.push({ path: f.path, content: canonicalJson(next) });
    } else if (f.path.startsWith("tasks/") || f.path.startsWith("rules/")) {
      const isRule = f.path.startsWith("rules/");
      const holder = isRule ? f.obj.task : f.obj;
      if (!isObj(holder) || typeof holder.project !== "string" || holder.initiative !== undefined) continue;
      const inherited = projectInitiative.get(holder.project);
      if (inherited === undefined) continue;
      const next = { ...holder, initiative: inherited };
      writes.push({ path: f.path, content: canonicalJson(isRule ? { ...f.obj, task: next } : next) });
    }
  }
  return writes;
}

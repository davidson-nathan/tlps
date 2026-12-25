import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Keep generated output recoverable when a build needs a clean destination.
export function preservePath(path) {
  const source = resolve(path);
  try {
    lstatSync(source);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  const backupRoot = join(homedir(), ".codex-backups");
  mkdirSync(backupRoot, { recursive: true });
  const backup = mkdtempSync(join(backupRoot, "tlps-build-"));
  const local = relative(repository, source);
  const originalPath = local && !local.startsWith(`..${sep}`) && local !== ".." && !isAbsolute(local)
    ? local : join("external", source.slice(parse(source).root.length));
  const destination = join(backup, originalPath);
  mkdirSync(dirname(destination), { recursive: true });
  if (process.platform === "win32") {
    // The destination is in a newly created directory.
    renameSync(source, destination);
  } else {
    const result = spawnSync("mv", ["-n", source, destination], { encoding: "utf8" });
    if (result.error || result.status !== 0) {
      throw result.error ?? new Error(`Cannot preserve ${source}: ${result.stderr}`);
    }
    try {
      lstatSync(source);
      throw new Error(`Source remains in place after backup: ${source}`);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
  console.log(`Preserved ${source} at ${destination}`);
  return destination;
}

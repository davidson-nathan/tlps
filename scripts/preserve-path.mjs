import { cpSync, lstatSync, mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repository = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// A rename cannot cross filesystem volumes, including Windows drive letters.
export function moveToBackup(source, destination, rename = renameSync) {
  try {
    rename(source, destination);
  } catch (error) {
    if (error.code !== "EXDEV") throw error;
    // Keep the original intact if copying fails.
    cpSync(source, destination, {
      recursive: true,
      force: false,
      errorOnExist: true,
      verbatimSymlinks: true,
      preserveTimestamps: true,
    });
    rmSync(source, { recursive: true });
  }
}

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
  moveToBackup(source, destination);
  console.log(`Preserved ${source} at ${destination}`);
  return destination;
}

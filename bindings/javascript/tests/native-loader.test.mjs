import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { preservePath } from "../../../scripts/preserve-path.mjs";

const loaderPath = fileURLToPath(new URL("../src/native.mjs", import.meta.url));

function runLoader(source) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", source], {
    encoding: "utf8",
  });
}

test("loader reports unsupported Node targets with the detected architecture", () => {
  const result = runLoader(`
    Object.defineProperty(process, "arch", { value: "ia32" });
    try { await import(${JSON.stringify(pathToFileURL(loaderPath).href)}); process.exit(1); }
    catch (error) {
      if (error.code !== "ERR_TLPS_UNSUPPORTED_TARGET" || !error.message.includes("ia32")) process.exit(2);
    }
  `);
  assert.equal(result.status, 0, result.stderr);
});

test("loader reports musl Linux as unsupported", { skip: process.platform !== "linux" }, () => {
  const result = runLoader(`
    process.report.getReport = () => ({ header: {} });
    try { await import(${JSON.stringify(pathToFileURL(loaderPath).href)}); process.exit(1); }
    catch (error) {
      if (error.code !== "ERR_TLPS_UNSUPPORTED_TARGET" || !error.message.includes("musl")) process.exit(2);
    }
  `);
  assert.equal(result.status, 0, result.stderr);
});

test("loader reports a missing package-relative prebuild", () => {
  const root = mkdtempSync(join(tmpdir(), "tlps-loader-"));
  const copiedLoader = join(root, "src", "native.mjs");
  try {
    mkdirSync(join(root, "src"), { recursive: true });
    copyFileSync(loaderPath, copiedLoader);
    const result = runLoader(`
      try { await import(${JSON.stringify(pathToFileURL(copiedLoader).href)}); process.exit(1); }
      catch (error) {
        if (error.code !== "ERR_TLPS_PREBUILD_NOT_FOUND" || !error.message.includes("prebuilds")) process.exit(2);
      }
    `);
    assert.equal(result.status, 0, result.stderr);
  } finally {
    preservePath(root);
  }
});

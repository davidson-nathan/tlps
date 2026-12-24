import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function parseArguments(args: string[]): { vsix?: string } {
  let vsix: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === "--vsix") {
      const value = args[index + 1];
      if (!value) throw new Error("--vsix requires a package path");
      vsix = resolve(value);
      index += 1;
    } else {
      throw new Error(`Unknown argument: ${args[index]}`);
    }
  }
  return { vsix };
}

function main(): number {
  const options = parseArguments(process.argv.slice(2));
  const code = process.env.TLPS_VSCODE_BIN ?? "code";
  const extensionPath = resolve(__dirname, "../..");
  const profile = mkdtempSync(join(tmpdir(), "tlps-vscode-host-"));
  const args = [
    "--no-sandbox",
    "--disable-gpu",
    `--user-data-dir=${join(profile, "user-data")}`,
    `--extensions-dir=${join(profile, "extensions")}`,
  ];
  if (options.vsix) args.push("--install-extension", options.vsix);
  args.push(
    `--extensionDevelopmentPath=${extensionPath}`,
    `--extensionTestsPath=${resolve(__dirname, "host.js")}`,
  );

  try {
    const result = spawnSync(code, args, { stdio: "inherit" });
    if (result.error) throw result.error;
    return result.status ?? 1;
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}

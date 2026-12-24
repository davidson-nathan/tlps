import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

const packageDir = resolve(__dirname, "../..");
const readme = readFileSync(resolve(packageDir, "README.md"), "utf8");
const development = readFileSync(resolve(packageDir, "DEVELOPMENT.md"), "utf8");
const manifest = JSON.parse(readFileSync(resolve(packageDir, "package.json"), "utf8"));

test("extension guide documents contributed commands and settings", () => {
  for (const command of manifest.contributes.commands) {
    assert.ok(readme.includes(command.command), `extension guide omits ${command.command}`);
    assert.ok(readme.includes(command.title), `extension guide omits ${command.title}`);
  }
  for (const [setting, config] of Object.entries(manifest.contributes.configuration.properties)) {
    assert.ok(readme.includes(setting), `extension guide omits ${setting}`);
    assert.ok(readme.includes(String((config as { default: unknown }).default)),
      `extension guide omits the default for ${setting}`);
  }
});

test("extension guide documents quick fixes and the Schema Explorer", () => {
  for (const code of ["TLPS6004", "TLPS2004", "TLPS6009", "TLPS4002", "TLPS4004", "TLPS3001"]) {
    assert.ok(readme.includes(code), `extension guide omits quick-fix diagnostic ${code}`);
  }
  assert.match(readme, /`QuickFix`/);
  assert.match(readme, /Schema Explorer/);
});

test("extension guides document platform targets and repository commands", () => {
  for (const target of ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "win32-x64"]) {
    assert.ok(readme.includes(target), `extension guide omits ${target}`);
    assert.ok(development.includes(target), `development guide omits ${target}`);
  }
  for (const command of [
    "make install-vscode",
    "make test-vscode",
    "make test-vscode-host",
    "make package-vscode",
    "make package-vscode-all",
  ]) {
    assert.ok(development.includes(command), `development guide omits ${command}`);
  }
});

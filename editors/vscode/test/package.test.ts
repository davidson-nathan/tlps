import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

const packageDir = resolve(__dirname, "../..");

test("the package runtime list contains every compiled extension dependency", async () => {
  const packageModule = await import(pathToFileURL(join(packageDir, "package.mjs")).href) as {
    runtimeFiles: string[];
  };
  const listed = new Set(packageModule.runtimeFiles);
  const visited = new Set<string>();
  const pending = ["out/extension.js", "out/engine-worker.js"];
  const sourcePattern = /(?:require\s*\(\s*|import\s*\(\s*)["'](\.[^"']+)["']\s*\)/g;

  while (pending.length > 0) {
    const file = pending.pop()!;
    if (visited.has(file)) continue;
    visited.add(file);
    assert.ok(listed.has(file), `package runtime list is missing ${file}`);
    const source = readFileSync(join(resolve(packageDir, "out"), file.slice(4)), "utf8");
    for (const match of source.matchAll(sourcePattern)) {
      const dependency = resolve(dirname(join(resolve(packageDir, "out"), file.slice(4))), match[1]);
      const compiled = dependency.endsWith(".js") ? dependency : `${dependency}.js`;
      const relative = `out/${compiled.slice(resolve(packageDir, "out").length + 1)}`;
      pending.push(relative);
    }
  }

  assert.deepEqual([...listed].sort(), [...visited].sort());
});

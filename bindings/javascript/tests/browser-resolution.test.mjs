import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { join } from "node:path";
const require = createRequire(
  process.env.WASM_BUILD_DEPS ? join(process.env.WASM_BUILD_DEPS, "package.json") : import.meta.url,
);
const { build } = require("esbuild");

test("browser bundlers select the Wasm root entry", async () => {
  const result = await build({
    stdin: {
      contents: 'import { init, parse } from "@nathansan/tlps"; export { init, parse };',
      resolveDir: fileURLToPath(new URL("..", import.meta.url)),
    },
    bundle: true,
    platform: "browser",
    format: "esm",
    write: false,
    metafile: true,
  });
  const inputs = Object.keys(result.metafile.inputs);
  assert.ok(inputs.some((path) => path.endsWith("wasm-dist/index.mjs")));
  assert.ok(
    !inputs.some((path) => path.endsWith("src/native.mjs") || path.endsWith("src/binding.cjs")),
  );
});

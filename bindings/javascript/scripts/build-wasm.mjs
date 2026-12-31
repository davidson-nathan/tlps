import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(root, "../..");
const require = createRequire(
  process.env.WASM_BUILD_DEPS
    ? path.join(process.env.WASM_BUILD_DEPS, "package.json")
    : path.join(root, "package.json"),
);
const emnapi = path.dirname(require.resolve("emnapi/package.json"));
const { build } = require("esbuild");
const work = await mkdtemp(path.join(tmpdir(), "tlps-wasm-"));
const out = path.join(root, "wasm-dist");
function run(command, args) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + " failed with exit code " + result.status);
}
const cbuild = path.join(work, "c");
run("emcmake", ["cmake", "-S", path.join(repo, "c"), "-B", cbuild, ...["-DTLPS_BUILD_SHARED=OFF"]]);
run("cmake", ["--build", cbuild, "--target", "tlps_c", "--parallel"]);
const binding = path.join(work, "binding.mjs");
// Some Emscripten releases no longer expose emnapi's decoder-view macro.
// This build uses unshared WebAssembly memory, so a heap subarray is sufficient.
const napiLibrary = path.join(work, "library_napi.js");
const napiSource = await readFile(path.join(emnapi, "dist/library_napi.js"), "utf8");
await writeFile(
  napiLibrary,
  napiSource.replaceAll(
    "{{{ getUnsharedTextDecoderView('HEAPU8', 'ptr', 'end') }}}",
    "HEAPU8.subarray(ptr, end)",
  ),
);
run("emcc", [
  "-O2",
  "-DBUILDING_NODE_EXTENSION",
  ...["-DNODE_GYP_MODULE_NAME=tlps_napi"],
  "-I" + path.join(emnapi, "include/node"),
  "-I" + path.join(repo, "c/include"),
  ...["addon.c", "document.c", "value.c", "schema.c", "diagnostic.c"].map((name) =>
    path.join(root, "native", name),
  ),
  path.join(cbuild, "libtlps_c.a"),
  "-L" + path.join(emnapi, "lib/wasm32-emscripten"),
  "--js-library=" + napiLibrary,
  "-sWASM_BIGINT=1",
  "-sALLOW_MEMORY_GROWTH=1",
  "-sALLOW_TABLE_GROWTH=1",
  "-sMODULARIZE=1",
  "-sEXPORT_ES6=1",
  "-sENVIRONMENT=web,worker",
  "-sEXPORTED_FUNCTIONS=['_malloc','_free','_napi_register_wasm_v1','_node_api_module_get_api_version_v1']",
  "-sEXPORTED_RUNTIME_METHODS=['emnapiInit']",
  "-o",
  binding,
  "-lemnapi-basic",
]);
await mkdir(out, { recursive: true });
await build({
  entryPoints: [path.join(root, "wasm/entry.mjs")],
  outfile: path.join(out, "index.mjs"),
  bundle: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  nodePaths: [path.join(emnapi, "..")],
  plugins: [
    {
      name: "wasm-backend",
      setup(plugin) {
        plugin.onResolve({ filter: /^#wasm-binding$/ }, () => ({ path: binding }));
        plugin.onResolve({ filter: /^#wasm-inline$/ }, () => ({
          path: "binding",
          namespace: "inline-wasm",
        }));
        plugin.onLoad({ filter: /.*/, namespace: "inline-wasm" }, async () => {
          const bytes = await readFile(path.join(work, "binding.wasm"));
          return {
            contents: "export default " + JSON.stringify(bytes.toString("base64")),
            loader: "js",
          };
        });
        // Node-API UTF-8 strings preserve a leading U+FEFF. TextDecoder's
        // default strips it, which would break lossless rendering.
        plugin.onLoad({ filter: /binding\.mjs$/ }, async (args) => {
          if (args.path !== binding) return undefined;
          const source = await readFile(binding, "utf8");
          const utf8 = source.replace(
            /new TextDecoder(?:\(\))?(?=[:;])/g,
            'new TextDecoder("utf-8", { ignoreBOM: true })',
          );
          if (utf8 === source)
            throw new Error("Review emnapi UTF decoding after updating the toolchain.");
          const assetUrl = 'new URL("binding.wasm",import.meta.url).href';
          if (!utf8.includes(assetUrl))
            throw new Error("Review Emscripten asset loading after updating the toolchain.");
          const contents = utf8
            .replace(assetUrl, '"binding.wasm"')
            .replaceAll(
              'new TextDecoder("utf-16le")',
              'new TextDecoder("utf-16le", { ignoreBOM: true })',
            );
          return { contents, loader: "js", resolveDir: path.dirname(binding) };
        });
        plugin.onResolve({ filter: /^\.\/native\.mjs$/ }, (args) =>
          args.importer.startsWith(path.join(root, "src") + path.sep)
            ? { path: path.join(root, "wasm/native.mjs") }
            : undefined,
        );
      },
    },
  ],
});
await copyFile(path.join(work, "binding.wasm"), path.join(out, "binding.wasm"));
await copyFile(
  path.join(root, "wasm/THIRD_PARTY_NOTICES.txt"),
  path.join(out, "THIRD_PARTY_NOTICES.txt"),
);
console.log("Wasm browser bundle:", out);

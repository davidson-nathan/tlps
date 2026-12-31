import createModule from "#wasm-binding";
import wasmBase64 from "#wasm-inline";
import { createContext } from "@emnapi/runtime";

// The runtime context must live as long as any native handles.
let pending;
let context;
export function loadBinding(options = {}) {
  if (!pending) {
    pending = (async () => {
      const ctx = createContext();
      try {
        // Keep the default build independent of bundler asset paths, including
        // dependency prebundling in development servers.
        const moduleOptions =
          options.wasmBinary || options.locateFile
            ? { ...options }
            : {
                ...options,
                wasmBinary: Uint8Array.from(atob(wasmBase64), (character) =>
                  character.charCodeAt(0),
                ),
              };
        // Support Emscripten builds that load through instantiateWasm and
        // do not consume the wasmBinary module option.
        if (moduleOptions.wasmBinary && !moduleOptions.instantiateWasm) {
          const compiled = await WebAssembly.compile(moduleOptions.wasmBinary);
          moduleOptions.instantiateWasm = (imports, receive) => {
            const instance = new WebAssembly.Instance(compiled, imports);
            receive(instance, compiled);
            return instance.exports;
          };
        }
        const module = await createModule(moduleOptions);
        const binding = module.emnapiInit({ context: ctx });
        context = ctx;
        return binding;
      } catch (error) {
        ctx.destroy();
        pending = undefined;
        throw error;
      }
    })();
  }
  return pending;
}

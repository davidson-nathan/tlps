import { loadBinding } from "./runtime.mjs";

let binding;
export const native = new Proxy(Object.create(null), {
  get(_target, key) {
    if (!binding) throw new Error("TLPS WebAssembly is not initialized. Call await init() first.");
    return binding[key];
  },
});
export async function init(options) {
  binding = await loadBinding(options);
}

import * as api from "../wasm-dist/index.mjs";
try {
  await api.init();
  const document = api.parse('const value = "worker";');
  try {
    if (document.value("value").scalar !== "worker") throw new Error("Incorrect worker value");
  } finally {
    document.close();
  }
  self.postMessage({ ok: true });
} catch (error) {
  self.postMessage({ ok: false, error: error.stack ?? String(error) });
}

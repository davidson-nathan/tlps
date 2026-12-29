import * as assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { test } from "node:test";
import { resolve } from "node:path";

test("worker loads the engine and returns plain analysis data", async () => {
  const worker = new Worker(resolve(__dirname, "../../out/engine-worker.js"));
  try {
    const messages: any[] = [];
    const receive = async (predicate: (message: any) => boolean): Promise<any> => {
      const existing = messages.find(predicate);
      if (existing) return existing;
      return new Promise((resolveMessage, reject) => {
        const timeout = setTimeout(() => reject(new Error("worker response timed out")), 10_000);
        const listener = (message: any) => {
          messages.push(message);
          if (predicate(message)) {
            clearTimeout(timeout);
            worker.off("message", listener);
            resolveMessage(message);
          }
        };
        worker.on("message", listener);
      });
    };
    const readyPromise = receive((message) => message.type === "ready" || message.type === "unavailable");
    const ready = await readyPromise;
    assert.equal(ready.type, "ready");
    assert.equal(ready.abiVersion, "1.0");
    assert.equal(ready.languageContract, "0.3");

    worker.postMessage({ type: "analyze", id: 1, text: "const sample = 1", schemaSlice: "" });
    const valid = await receive((message) => message.type === "result" && message.id === 1);
    assert.equal(valid.snapshot.declarations.length, 1);
    assert.deepEqual(valid.snapshot.diagnostics, []);

    worker.postMessage({ type: "analyze", id: 3, text: "// note\nconst sample=1;", canonical: true });
    const canonical = await receive((message) => message.type === "result" && message.id === 3);
    assert.equal(canonical.snapshot.canonical, "const sample = 1;\n");

    worker.postMessage({
      type: "analyze",
      id: 2,
      text: "const sample = ;",
      schemaSlice: "struct Point { x: int32 }",
    });
    const invalid = await receive((message) => message.type === "result" && message.id === 2);
    assert.ok(invalid.snapshot.diagnostics.length > 0);
    assert.ok(invalid.snapshot.schema);
  } finally {
    await worker.terminate();
  }
});

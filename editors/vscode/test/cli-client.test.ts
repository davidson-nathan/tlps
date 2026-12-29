import assert from "node:assert/strict";
import test from "node:test";
import { Script } from "node:vm";
import "./vscode-mock";
import { queryHtml } from "../src/query-panel";
import { findExecutable, runProcess, TlpsCli, withinPath } from "../src/cli-client";

test("CLI process uses argument arrays and returns stdout", async () => {
  const result = await runProcess(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], "hello", 5000, 1024);
  assert.equal(result, "hello");
  await assert.rejects(runProcess(process.execPath, ["-e", "process.stderr.write('bad');process.exit(1)"], "", 5000, 1024), /bad/);
});

test("CLI process enforces output limits, cancellation and timeouts", async () => {
  await assert.rejects(runProcess(process.execPath, ["-e", "process.stdout.write('x'.repeat(2048))"], "", 5000, 1024), /limit/);
  const controller = new AbortController();
  const running = runProcess(process.execPath, ["-e", "setTimeout(()=>{}, 10000)"], "", 5000, 1024, controller.signal);
  controller.abort();
  await assert.rejects(running, /cancelled/);
  await assert.rejects(runProcess(process.execPath, ["-e", "setTimeout(()=>{}, 10000)"], "", 30, 1024), /timed out/);
});

test("CLI refuses untrusted workspaces and relative executable paths", async () => {
  const cli = new TlpsCli(() => ({ executable: process.execPath, trusted: false, workspacePaths: [],
    timeoutMs: 5000, maxOutputBytes: 1024 }));
  await assert.rejects(cli.info(), /trusted/);
  await assert.rejects(findExecutable("./tlps", []), /absolute/);
  assert.equal(withinPath("/workspace", "/workspace/bin/tlps"), true);
  assert.equal(withinPath("/workspace", "/workspace-other/tlps"), false);
});

test("CLI query integration with a provided executable", { skip: !process.env.TLPS_TEST_CLI }, async () => {
  const cli = new TlpsCli(() => ({ executable: process.env.TLPS_TEST_CLI!, trusted: true, workspacePaths: [],
    timeoutMs: 5000, maxOutputBytes: 1024 * 1024 }));
  assert.equal((await cli.query("const server = { port: 8080 };", ".server.port")).trim(), "8080");
  assert.equal((await cli.query("const server = { port: 8080 };", ".port", { name: "server" })).trim(), "8080");
  await assert.rejects(cli.query("const x = 1;", ".x | unknown"), /unknown/);
  assert.match(await cli.query("struct Point { x: int32 }", ".Point.name", { schema: true }), /Point/);
  assert.match(await cli.help(), /Usage: tlps/);
});

// Load VS Code's module shim before importing the panel.
test("query panel script is valid JavaScript", async () => {
  const html = queryHtml("testnonce");
  const script = html.match(/<script nonce="testnonce">([\s\S]*?)<\/script>/)?.[1];
  assert.ok(script);
  assert.doesNotThrow(() => new Script(script));
  assert.ok(html.includes("Content-Security-Policy"));
});

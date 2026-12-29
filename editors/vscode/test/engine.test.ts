import * as assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";
import { EngineSession, syntaxSizeAllowed, type EngineTiming } from "../src/engine";

class FakeWorker extends EventEmitter {
  readonly messages: any[] = [];
  terminated = false;

  postMessage(message: unknown): void {
    this.messages.push(message);
  }

  terminate(): Promise<number> {
    this.terminated = true;
    return Promise.resolve(0);
  }

  send(message: unknown): void {
    this.emit("message", message);
  }
}

class FakeClock {
  time = 0;
  private next = 0;
  private tasks = new Map<number, { at: number; callback: () => void }>();

  readonly timing: EngineTiming = {
    watchdogMs: 30_000,
    restartThrottleMs: 60_000,
    selfCheckMs: 2_000,
    setTimeout: ((callback: (...args: unknown[]) => void, delay?: number) => {
      const id = ++this.next;
      this.tasks.set(id, { at: this.time + (delay ?? 0), callback: () => callback() });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout,
    clearTimeout: ((id: ReturnType<typeof setTimeout>) => {
      this.tasks.delete(id as unknown as number);
    }) as typeof clearTimeout,
  };

  advance(ms: number): void {
    this.time += ms;
    for (const [id, task] of [...this.tasks]) {
      if (task.at <= this.time) {
        this.tasks.delete(id);
        task.callback();
      }
    }
  }
}

function makeSession(clock = new FakeClock(), workers: FakeWorker[] = []) {
  const session = new EngineSession(
    () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    8,
    () => clock.time,
    clock.timing,
  );
  workers[0].send({ type: "ready", abiVersion: "1.0", languageContract: "0.3" });
  return { session, clock, workers };
}

test("mailbox preserves active diagnostics and keeps the latest queued request", async () => {
  const { session, workers } = makeSession();
  const active = session.analyze("first", "", 1);
  const replaced = session.analyze("second", "", 2);
  const newest = session.analyze("third", "", 3);
  assert.equal(workers[0].messages.length, 1);
  assert.equal((await replaced), undefined);
  workers[0].send({ type: "result", id: workers[0].messages[0].id, snapshot: { declarations: [], diagnostics: [] } });
  assert.equal((await active)?.version, 1);
  assert.equal(workers[0].messages.length, 2);
  assert.equal(workers[0].messages[1].text, "third");
  workers[0].send({ type: "result", id: workers[0].messages[1].id, snapshot: { declarations: [], diagnostics: [] } });
  assert.equal((await newest)?.version, 3);
  session.dispose();
});

test("oversize documents are not sent to the worker", async () => {
  const { session, workers } = makeSession();
  assert.equal(await session.analyze("123456789"), undefined);
  assert.equal(workers[0].messages.length, 0);
  session.dispose();
});

test("syntax parsing is limited to two MiB of UTF-8 text", () => {
  assert.equal(syntaxSizeAllowed("x".repeat(2 * 1024 * 1024)), true);
  assert.equal(syntaxSizeAllowed("x".repeat(2 * 1024 * 1024 + 1)), false);
  assert.equal(syntaxSizeAllowed("é".repeat(1024 * 1024 + 1)), false);
});

test("watchdog replaces a stuck worker and dispatches the retained queued request", async () => {
  const { session, clock, workers } = makeSession();
  const result = session.analyze("work");
  const queued = session.analyze("queued", "", 2);
  clock.advance(30_000);
  assert.equal(session.status.state, "starting");
  assert.equal(session.busy, false);
  assert.equal(workers[0].terminated, true);
  assert.equal(await session.analyze("later"), undefined);
  assert.equal(await result, undefined);
  assert.equal(workers.length, 2);
  workers[1].send({ type: "ready", abiVersion: "1.0" });
  assert.equal(workers[1].messages.length, 1);
  assert.equal(workers[1].messages[0].text, "queued");
  workers[1].send({
    type: "result",
    id: workers[1].messages[0].id,
    snapshot: { declarations: [], diagnostics: [] },
  });
  assert.equal((await queued)?.version, 2);
  session.dispose();
});

test("manual restart is idle-only and throttled to once per minute", () => {
  const { session, clock, workers } = makeSession();
  const active = session.analyze("work");
  assert.equal(session.restart(), false);
  workers[0].send({ type: "result", id: workers[0].messages[0].id, snapshot: { declarations: [], diagnostics: [] } });
  void active;
  assert.equal(session.restart(), true);
  assert.equal(session.restart(), false);
  clock.advance(60_000);
  assert.equal(session.restart(), true);
  assert.equal(workers[0].terminated, true);
  session.dispose();
});

test("failed worker self-check reports an unavailable state", () => {
  const { session, workers } = makeSession();
  assert.equal(session.restart(), true);
  const current = workers[workers.length - 1];
  current.send({ type: "unavailable", message: "Engine self-check failed" });
  assert.equal(session.status.state, "unavailable");
  assert.match(session.status.message, /self-check failed/);
  session.dispose();
});

test("canonical requests survive newer background analysis", async () => {
  const { session, workers } = makeSession();
  const active = session.analyze("a");
  const canonical = session.analyze("b", "", 0, true);
  const background = session.analyze("c");
  workers[0].send({ type: "result", id: workers[0].messages[0].id, snapshot: { declarations: [], diagnostics: [] } });
  await active;
  assert.equal(workers[0].messages[1].text, "b");
  assert.equal(workers[0].messages[1].canonical, true);
  workers[0].send({ type: "result", id: workers[0].messages[1].id, snapshot: { declarations: [], diagnostics: [], canonical: "b" } });
  assert.equal((await canonical)?.canonical, "b");
  assert.equal(workers[0].messages[2].text, "c");
  workers[0].send({ type: "result", id: workers[0].messages[2].id, snapshot: { declarations: [], diagnostics: [] } });
  await background;
  session.dispose();
});

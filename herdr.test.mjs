import { EventEmitter } from "node:events";
import { bridge } from "./bridge.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { selectTerminal } from "./session.mjs";

test("new requires explicit selection, records a unique key and waits before launching Claude", async () => {
  const calls = [];
  const box = {
    id: "sbx",
    commands: { run: async () => ({ exitCode: 0 }) },
    async waitUntilRunning() {
      calls.push("wait");
    },
    terminals: {
      start(program, options) {
        calls.push([program, options.cwd]);
      },
    },
  };
  const client = {
    list: async () => [],
    async create(options) {
      calls.push(options);
      return box;
    },
  };
  await assert.rejects(selectTerminal(client, "claude", async () => "1", {}));
  assert.deepEqual(calls, []);
  await selectTerminal(client, "claude", async () => "new", {}, "tools");
  assert.equal(calls[0].ttlSeconds, 3600);
  assert.ok(calls[0].idempotencyKey);
  assert.deepEqual(calls[0].template, { name: "tools" });
  assert.deepEqual(calls.slice(1), ["wait", ["claude", "/workspace"]]);
});

test("the session picker requires an explicit kill and never deletes the Sandbox", async () => {
  const killed = [];
  const client = {
    list: async () => [
      {
        id: "sbx_test",
        initial: { status: "running" },
        terminals: {
          list: async () => ["tty"],
          terminate: async (id) => killed.push(id),
        },
      },
    ],
  };
  const answers = ["1", "1", "cancel", "1", "1", "kill"];
  const run = () =>
    selectTerminal(client, "sessions", async () => answers.shift(), {});
  await assert.rejects(run());
  assert.deepEqual(killed, []);
  await run();
  assert.deepEqual(killed, ["tty"]);
});

test("new terminals catch up after selection and coalesce resizes during a blocked write", async () => {
  const output = Object.assign(new EventEmitter(), {
    rows: 24,
    columns: 80,
    write: () => true,
  });
  const input = Object.assign(new EventEmitter(), {
    setRawMode() {},
    resume() {},
    pause() {},
  });
  const writes = [];
  const blocked = Promise.withResolvers();
  const caughtUp = Promise.withResolvers();
  const terminal = {
    detach() {},
    async resize(size) {
      writes.push(size.cols);
      if (writes.length === 1) await blocked.promise;
      else caughtUp.resolve();
    },
    async *[Symbol.asyncIterator]() {
      for (let cols = 101; cols <= 150; cols++) {
        output.columns = cols;
        output.emit("resize");
      }
      assert.deepEqual(writes, [100]);
      blocked.resolve();
      await caughtUp.promise;
      yield { type: "exit", exitCode: 0 };
    },
  };
  const sandbox = {
    commands: { run: async () => ({ exitCode: 0 }) },
    id: "sbx",
    initial: { status: "running" },
    terminals: {
      start(_, options) {
        assert.equal(options.cols, 80);
        output.columns = 100;
        return terminal;
      },
    },
  };
  const selected = await selectTerminal(
    { list: async () => [sandbox] },
    "codex",
    async () => "1",
    { rows: 24, cols: 80 },
  );
  assert.equal(await bridge(selected, false, input, output), 0);
  assert.deepEqual(writes, [100, 150]);
});

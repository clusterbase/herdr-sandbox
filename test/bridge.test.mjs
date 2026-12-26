import { EventEmitter } from "node:events";
import { bridge } from "../src/bridge.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { selectTerminal } from "../src/session.mjs";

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
    { create: async () => ({ ...sandbox, waitUntilRunning: async () => {} }) },
    "codex",
    async () => "new",
    { rows: 24, cols: 80 },
    undefined,
    { begin: async () => "key" },
  );
  assert.deepEqual(await bridge(selected.terminal, false, input, output), {
    code: 0,
    interrupted: false,
  });
  assert.deepEqual(writes, [100, 150]);
});

for (const action of ["exit", "detach"]) {
  test(`${action} clears stale guest output after restoring the main screen`, async () => {
    const screen = [];
    const output = Object.assign(new EventEmitter(), {
      rows: 24,
      columns: 80,
      write(data) {
        screen.push(data);
        return true;
      },
    });
    const input = Object.assign(new EventEmitter(), {
      isRaw: false,
      setRawMode(raw) {
        this.isRaw = raw;
      },
      resume() {},
      pause() {},
    });
    const terminal = {
      detach() {},
      async resize() {},
      async *[Symbol.asyncIterator]() {
        yield { type: "output", data: "\x1b[?1049hCodex" };
        if (action === "detach") {
          input.emit("data", Buffer.from([0x1d]));
          return;
        }
        yield { type: "output", data: "\x1b[?1049lCodex exited.\r\n# " };
        yield { type: "exit", exitCode: 0 };
      },
    };
    const result = await bridge(terminal, false, input, output);
    assert.equal(result.interrupted, false);
    assert.equal(Boolean(result.detached), action === "detach");
    assert.equal(input.isRaw, false);
    assert.equal(input.listenerCount("data"), 0);
    const rendered = screen.join("");
    assert.ok(
      rendered.lastIndexOf("\x1b[?1049l") <
        rendered.lastIndexOf("\x1b[H\x1b[2J"),
    );
  });
}

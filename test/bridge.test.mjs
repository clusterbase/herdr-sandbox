import { SandboxError } from "@clusterbase/sdk";
import { EventEmitter } from "node:events";
import { bridge } from "../src/bridge.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { selectTerminal } from "../src/session.mjs";

test("new terminals catch up after selection and coalesce resizes during a blocked write", async () => {
  const { input, output } = pane();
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
  assert.deepEqual(await bridge(selected, {}, input, output), {
    code: 0,
    interrupted: false,
  });
  assert.deepEqual(writes, [100, 150]);
});

function pane() {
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
  return { input, output, screen };
}

for (const action of ["exit", "detach"]) {
  test(`${action} clears stale guest output after restoring the main screen`, async () => {
    const { screen, input, output } = pane();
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
    const result = await bridge({ terminal }, {}, input, output);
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

function droppedSession(error, attach = assert.fail) {
  return {
    box: { id: "sbx_test", terminals: { attach } },
    terminal: {
      id: "original",
      async resize() {},
      detach() {},
      async *[Symbol.asyncIterator]() {
        yield { type: "output", data: "\x1b[?1049hCodex" };
        throw error;
      },
    },
  };
}

test("pause can finish after the PTY closes, and Esc leaves the Sandbox asleep", async () => {
  const { input, output } = pane();
  const states = ["running", "paused"];
  const ui = {
    progress() {},
    async state(id, pause, signal) {
      assert.equal(id, "sbx_test");
      assert.equal(pause, false);
      assert.ok(signal instanceof AbortSignal);
      return states.shift();
    },
    async choose(title, options) {
      assert.equal(input.isRaw, false);
      assert.equal(input.listenerCount("data"), 0);
      assert.equal(title, "Sandbox paused");
      assert.deepEqual(
        options.map((o) => o.label),
        ["Close", "Resume session"],
      );
    },
  };
  const session = droppedSession(new SandboxError("pty_unavailable"));
  assert.deepEqual(await bridge(session, ui, input, output), {
    code: 0,
    interrupted: true,
  });
  assert.equal(states.length, 0);
});

test("a cancelled stream can resume the same PTY after a confirmed pause", async () => {
  const { input, output } = pane();
  const calls = [];
  const ui = {
    progress() {},
    state: async () => "paused",
    async choose(title) {
      assert.equal(title, "Sandbox paused");
      calls.push("resume");
      return "reconnect";
    },
  };
  const session = droppedSession(new SandboxError("cancelled"), async (id) => {
    calls.push(id);
    return {
      async resize() {},
      detach() {},
      async *[Symbol.asyncIterator]() {
        yield { type: "exit", exitCode: 7 };
      },
    };
  });
  assert.deepEqual(await bridge(session, ui, input, output), {
    code: 7,
    interrupted: false,
  });
  assert.deepEqual(calls, ["resume", "original"]);
});

for (const state of ["running", "unknown", "offline", "deleted"]) {
  test(`cancelled stream with ${state} state does not claim a pause`, async () => {
    const { input, output } = pane();
    const ui = {
      progress() {},
      async state() {
        if (state === "unknown") throw new Error("offline");
        return state;
      },
      async choose(title, options, { details }) {
        assert.equal(title, "Terminal disconnected");
        assert.equal(options[0].value, "close");
        assert.equal(
          options.length,
          ["running", "unknown"].includes(state) ? 2 : 1,
        );
        assert.doesNotMatch(details.join(" "), /paused/i);
        if (state === "running")
          assert.equal(details[0], "Sandbox status · running");
        if (state === "offline") assert.match(details[0], /offline/);
        if (state === "unknown") assert.match(details[0], /Could not confirm/);
        return "close";
      },
    };
    const session = droppedSession(new SandboxError("cancelled"));
    assert.equal((await bridge(session, ui, input, output)).interrupted, true);
  });
}

test("local errors do not trigger Sandbox recovery", async () => {
  const { input, output } = pane();
  const error = new Error("local failure");
  await assert.rejects(bridge(droppedSession(error), {}, input, output), error);
});

test("a missing terminal never causes a replacement program to start", async () => {
  const { input, output } = pane();
  const session = droppedSession(new SandboxError("cancelled"), async () => {
    throw new SandboxError("pty_not_found");
  });
  const ui = {
    progress() {},
    state: async () => "paused",
    choose: async () => "reconnect",
  };
  await assert.rejects(
    bridge(session, ui, input, output),
    /Open Resume session/,
  );
});

for (const [action, code] of [
  ["Ctrl+]", 0],
  ["SIGTERM", 143],
]) {
  test(`${action} during the initial redraw does not prompt to reconnect`, async () => {
    const { input, output } = pane();
    const resizing = Promise.withResolvers();
    const terminal = {
      resize: () => resizing.promise,
      detach: () => resizing.reject(new SandboxError("terminal_closed")),
    };
    const result = bridge(
      { box: { id: "sbx_test" }, terminal, attached: true },
      { progress: assert.fail },
      input,
      output,
    );
    if (action === "Ctrl+]") input.emit("data", Buffer.from([0x1d]));
    else process.emit("SIGTERM", "SIGTERM");
    assert.deepEqual(await result, {
      code,
      interrupted: code !== 0,
      detached: true,
    });
    assert.equal(input.isRaw, false);
    assert.equal(input.listenerCount("data"), 0);
  });
}

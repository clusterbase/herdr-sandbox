import { EventEmitter } from "node:events";
import { bridge } from "./bridge.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { selectTerminal, finish } from "./session.mjs";

import { history, workspaceLabel } from "./history.mjs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "herdr-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const saved = await history(root, "org", "infra");
  const calls = [];
  const box = {
    initial: { status: "running" },
    waitUntilRunning: async () => calls.push("wait"),
    delete: async () => {
      calls.push("delete");
      return { status: "deleted" };
    },
    terminals: {
      list: async () => ["tty"],
      start: async (program) => calls.push(program),
      attach: async (id) => calls.push("attach " + id),
      terminate: async (id) => calls.push("kill " + id),
    },
  };
  const client = {
    create: async (opts) => {
      calls.push(opts);
      return box;
    },
    getByKey: async (key) => {
      calls.push(key);
      return box;
    },
  };
  return {
    root,
    saved,
    calls,
    box,
    client,
    run: (action, ...answers) =>
      selectTerminal(
        client,
        action,
        async (title, options) => {
          assert.ok(answers.length);
          const answer = answers.shift();
          if (answer) assert.ok(options.some((o) => o.value === answer));
          return answer;
        },
        {},
        undefined,
        saved,
      ),
  };
}

test("cancel does nothing and new shells persist without listing the organization", async (t) => {
  const { run, calls, saved, root } = await fixture(t);
  await run("shell", undefined);
  assert.deepEqual(calls, []);
  await run("shell", "new");
  const [record] = await saved.entries();
  assert.deepEqual(calls, [
    {
      template: { system: "development" },
      ttlSeconds: 0,
      idempotencyKey: record.key,
    },
    "wait",
    "/bin/sh",
  ]);
  assert.deepEqual(await (await history(root, "other", "infra")).entries(), []);
  assert.equal(workspaceLabel('{"workspace_cwd":"/home/me/infra"}'), "infra");
});

test("resume attaches by saved creation key and back never wakes or deletes", async (t) => {
  const { run, calls, saved } = await fixture(t);
  const key = await saved.begin("codex");
  await run("sessions", key, undefined, undefined);
  assert.deepEqual(calls, [key]);
  await run("sessions", key, "resume");
  assert.deepEqual(calls.slice(1), [key, "attach tty"]);
});

test("deletion needs confirmation and only removes the chosen record", async (t) => {
  const { run, calls, saved } = await fixture(t);
  const key = await saved.begin("codex");
  const other = await saved.begin("shell");
  await run("sessions", key, "delete", "back", undefined);
  assert.deepEqual(calls, [key]);
  await run("sessions", key, "delete", "delete");
  assert.deepEqual(calls, [key, key, "delete"]);
  assert.deepEqual(
    (await saved.entries()).map((e) => e.key),
    [other],
  );
});

test("expired sandboxes disappear without waking them", async (t) => {
  const { run, calls, saved, box } = await fixture(t);
  const key = await saved.begin("shell");
  box.initial.status = "deleted";
  await run("sessions", key, "close");
  assert.deepEqual(calls, [key]);
  assert.deepEqual(await saved.entries(), []);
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

test("stopping a terminal requires confirmation and keeps the Sandbox", async (t) => {
  const { run, calls, saved } = await fixture(t);
  const key = await saved.begin("codex");
  await run("sessions", key, "stop", "back", undefined);
  assert.deepEqual(calls, [key]);
  await run("sessions", key, "stop", "stop", undefined);
  assert.deepEqual(calls, [key, key, "kill tty"]);
  assert.equal((await saved.entries()).length, 1);
});
test("named templates have a disclosed deadline", async (t) => {
  const { client, saved, calls } = await fixture(t);
  await selectTerminal(
    client,
    "shell",
    async (title) => {
      assert.match(title, /24h/);
      return "new";
    },
    {},
    "custom",
    saved,
  );
  assert.equal(calls[0].ttlSeconds, 86400);
});
test("definitive create rejection leaves no saved entry", async (t) => {
  const { client, saved, run } = await fixture(t);
  client.create = async () => {
    throw Object.assign(new Error("denied"), { outcome: "rejected" });
  };
  await assert.rejects(run("shell", "new"), /denied/);
  assert.deepEqual(await saved.entries(), []);
});

test("exit defaults to leaving the sandbox and deletion needs separate confirmation", async (t) => {
  const { box, saved, calls } = await fixture(t);
  const entry = { action: "shell", key: await saved.begin("shell") };
  const session = { box, entry };
  await finish(
    session,
    async (_, options) => {
      assert.deepEqual(
        options.map((o) => o.value),
        ["leave", "delete"],
      );
      return undefined;
    },
    saved,
  );
  const answers = ["delete", "back", "leave", "delete", "delete"];
  await finish(session, async () => answers.shift(), saved);
  assert.deepEqual(calls, []);
  await finish(session, async () => answers.shift(), saved);
  assert.deepEqual(calls, ["delete"]);
});
test("harness picker labels the chosen agent and saves model and effort for resume", async (t) => {
  const { box, saved, client } = await fixture(t);
  const answers = ["claude", "model", "effort", "high", "new"];
  const titles = [];
  box.commands = { run: async () => ({ exitCode: 0 }) };
  box.terminals.start = async (program, { args }) => ({ program, args });
  const result = await selectTerminal(
    client,
    "open",
    async () => answers.shift(),
    {},
    undefined,
    saved,
    { model: async () => "sonnet", title: (title) => titles.push(title) },
  );
  assert.deepEqual(titles, ["Claude Code"]);
  assert.deepEqual(result.terminal, {
    program: "claude",
    args: ["--model", "sonnet", "--effort", "high"],
  });
  box.terminals.list = async () => [];
  const replay = [result.entry.key, "resume"];
  const resumed = await selectTerminal(
    client,
    "sessions",
    async () => replay.shift(),
    {},
    undefined,
    saved,
    { title: (title) => titles.push(title) },
  );
  assert.deepEqual(resumed.terminal, result.terminal);
  assert.deepEqual(titles, ["Claude Code", "Claude Code"]);
});

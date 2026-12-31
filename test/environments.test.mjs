import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import grpc from "@grpc/grpc-js";
import { selectTerminal } from "../src/session.mjs";
import { harnesses } from "../src/harnesses.mjs";
import {
  Recipes,
  buildEnvironments,
  pickEnvironment,
} from "../src/environments.mjs";
import { openDesktop } from "../src/desktop.mjs";

const recipe = {
  id: "env_demo",
  organizationId: "org",
  kind: 1,
  name: "Tools",
  version: "v1",
  requiresBuild: true,
  buildId: "build1",
  config: {
    base: "desktop",
    startupScript: "node -v",
    startupDirectory: "/workspace",
  },
};
function choose(...answers) {
  return async (title, options) => {
    assert.ok(answers.length, "Unexpected prompt: " + title);
    const answer = answers.shift();
    if (answer === undefined) return;
    assert.ok(
      options.some((o) => o.value === answer),
      title + " missing " + answer,
    );
    return answer;
  };
}

async function fakeCcp(t, body) {
  const dir = await mkdtemp(join(tmpdir(), "herdr-env-"));
  const path = process.env.PATH;
  t.after(async () => {
    process.env.PATH = path;
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(join(dir, "ccp"), "#!/bin/sh\ncd " + dir + "\n" + body, {
    mode: 0o700,
  });
  process.env.PATH = dir + ":" + path;
  return dir;
}
test("Build requests use CCP and validate version, organization, archive and build", async (t) => {
  await fakeCcp(t, "echo fixture");
  const requests = [];
  let stale = false;
  const server = new grpc.Server();
  server.addService(Recipes.service, {
    listEnvironments(call, cb) {
      assert.deepEqual(call.metadata.get("authorization"), ["Bearer fixture"]);
      requests.push(["ListEnvironments", call.request]);
      cb(null, {
        environments: [
          recipe,
          { ...recipe, archived: true },
          { ...recipe, organizationId: "other" },
        ],
      });
    },
    confirmEnvironment(call, cb) {
      requests.push(["ConfirmEnvironment", call.request]);
      cb(null, {
        environment: stale ? { ...recipe, buildId: "changed" } : recipe,
        confirmation: "ok",
      });
    },
  });
  const port = await new Promise((resolve, reject) =>
    server.bindAsync(
      "127.0.0.1:0",
      grpc.ServerCredentials.createInsecure(),
      (err, port) => (err ? reject(err) : resolve(port)),
    ),
  );
  t.after(() => server.forceShutdown());
  const api = buildEnvironments(
    "org",
    () => new Recipes("127.0.0.1:" + port, grpc.credentials.createInsecure()),
  );
  const listed = await api.list();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].config.startupScript, "node -v");
  await api.confirm(recipe);
  assert.deepEqual(requests, [
    ["ListEnvironments", { organizationId: "org" }],
    [
      "ConfirmEnvironment",
      {
        organizationId: "org",
        environmentId: "env_demo",
        expectedVersion: "v1",
      },
    ],
  ]);
  stale = true;
  await assert.rejects(api.confirm(recipe), /changed/);
});
test("unsupported recipes never silently become default desktops", async () => {
  for (const change of [
    { kind: 2 },
    { buildId: undefined },
    { config: { base: "desktop", startupDirectory: "/workspace/../etc" } },
  ]) {
    const ui = {
      environments: { list: async () => [{ ...recipe, ...change }] },
    };
    assert.equal(
      await pickEnvironment(ui, choose("0", "back", undefined)),
      undefined,
    );
  }
});

function fixture() {
  const log = [],
    record = { key: "key", action: "shell", workspace: "demo" };
  const box = {
    id: "sbx_test",
    initial: { status: "running" },
    waitUntilRunning: async () => {},
    commands: {
      run: async (...args) => {
        log.push(args);
        return { exitCode: 0 };
      },
    },
    terminals: {
      start: async () => {
        log.push("terminal");
        return {};
      },
      list: async () => [],
    },
  };
  const client = {
    create: async (opts) => {
      log.push(opts);
      return box;
    },
    getByKey: async () => box,
  };
  const saved = {
    workspace: "demo",
    entries: async () => [record],
    begin: async () => "key",
    update: async (_, patch) => Object.assign(record, structuredClone(patch)),
  };
  const ui = {
    review: async () => log.push("review"),
    environments: {
      list: async () => [recipe],
      confirm: async () => log.push("confirm"),
    },
  };
  const launch = (action, ...answers) =>
    selectTerminal(
      client,
      action,
      choose(...answers),
      {},
      undefined,
      saved,
      ui,
    );
  return { ui, launch, log, box, record };
}
const savedAnswers = ["environment", "0", "review", "use", "new"];
test("confirm before billing, pin the custom build and run startup only once", async () => {
  const f = fixture();
  await f.launch("shell", ...savedAnswers);
  assert.deepEqual(f.log, [
    "review",
    "confirm",
    {
      template: { name: "env_demo", expectedBuildId: "build1" },
      ttlSeconds: 86400,
      idempotencyKey: "key",
    },
    [
      "/bin/bash",
      ["-c", "node -v"],
      { workingDir: "/workspace", timeoutSeconds: 600, timeoutMs: 610000 },
    ],
    "terminal",
  ]);
  assert.deepEqual(f.record.environment, {
    name: "Tools",
    desktop: true,
    ready: true,
  });
  await f.launch("sessions", "key", "resume");
  assert.equal(f.log.length, 6);
  assert.equal(f.log.at(-1), "terminal");
});
test("a stale recipe fails before allocation and startup failure blocks the harness", async () => {
  const f = fixture();
  f.ui.environments.confirm = async () => {
    throw new Error("stale");
  };
  await assert.rejects(f.launch("shell", ...savedAnswers), /stale/);
  assert.deepEqual(f.log, ["review"]);
  const g = fixture();
  g.box.commands.run = async () => ({ exitCode: 4 });
  await assert.rejects(
    g.launch("shell", ...savedAnswers),
    /Startup script failed/,
  );
  assert.equal(g.record.environment.ready, false);
  assert.ok(!g.log.includes("terminal"));
  const before = g.log.length;
  await g.launch("sessions", "key", "resume");
  assert.deepEqual(g.log.slice(before), ["terminal"]);
});
test("desktop provisions only the chosen harness", async () => {
  for (const action of Object.keys(harnesses)) {
    const f = fixture();
    const s = await f.launch(action, "environment", "desktop", "new");
    assert.equal(s.entry.environment.desktop, true);
    assert.deepEqual(f.log[0], {
      template: { system: "desktop" },
      ttlSeconds: 0,
      idempotencyKey: "key",
    });
    if (action === "shell") assert.equal(f.log[1], "terminal");
    else {
      assert.equal(f.log[1][1][3], action);
      const script = f.log[1][1][1];
      assert.match(script, /sha256sum -c/);
      if (action === "pi") assert.match(script, /--location/);
    }
  }
});
test("the viewer uses CCP and closes on detach", async (t) => {
  const dir = await fakeCcp(
    t,
    `trap 'echo stopped > closed; exit' TERM
echo "$CCP_CONTEXT $*" > opened
while :; do sleep 0.05; done`,
  );
  const stop = openDesktop("sbx_test", assert.fail);
  t.after(stop);
  async function wait(file) {
    for (let i = 0; i < 100; i++) {
      const text = await readFile(join(dir, file), "utf8").catch(() => "");
      if (text) return text.trim();
      await delay(20);
    }
    assert.fail(file);
  }
  assert.equal(
    await wait("opened"),
    "production sandbox desktop sbx_test --ttl 1h",
  );
  stop();
  assert.equal(await wait("closed"), "stopped");
});

test("a saved recipe never reuses a local login preference or silently picks GitHub", async (t) => {
  const previous = process.env.CLAUDE_CODE_OAUTH_TOKEN;
  process.env.CLAUDE_CODE_OAUTH_TOKEN = "fixture";
  t.after(() => {
    if (previous === undefined) delete process.env.CLAUDE_CODE_OAUTH_TOKEN;
    else process.env.CLAUDE_CODE_OAUTH_TOKEN = previous;
  });
  const { configure } = await import("../src/launcher.mjs");
  const ui = {
    root: process.cwd(),
    environments: { list: async () => [recipe] },
  };
  const answers = ["environment", "0", "use", "new"];
  const plan = await configure(
    "claude",
    async (title, options) => {
      const value = answers.shift();
      if (value === "new")
        assert.ok(
          !options.some((o) => o.value === "github" || o.value === "local"),
        );
      return value;
    },
    undefined,
    ui,
    { share: true, copy: false },
  );
  assert.equal(plan.share, false);
  assert.equal(plan.github, undefined);
});

test("manage opens the active organization even for an empty list and refreshes after saving", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "herdr-console-"));
  const path = process.env.PATH;
  t.after(async () => {
    process.env.PATH = path;
    await rm(dir, { recursive: true, force: true });
  });
  const opener = process.platform === "darwin" ? "open" : "xdg-open";
  const out = join(dir, "url");
  await writeFile(
    join(dir, opener),
    '#!/bin/sh\nprintf %s "$1" > "' + out + '"\n',
    { mode: 0o755 },
  );
  process.env.PATH = dir;
  let calls = 0;
  const environments = buildEnvironments("org-one");
  environments.list = async () => (calls++ ? [recipe] : []);
  const selected = await pickEnvironment(
    { environments },
    choose("manage", "refresh", "0", "use"),
  );
  assert.equal(
    await readFile(out, "utf8"),
    "https://console.clusterbase.ai/console/org-one/environments",
  );
  assert.equal(selected.recipe, recipe);
  assert.equal(calls, 2);
});

test("Environment lists saved choices inline and focuses the current recipe", async () => {
  const current = { recipe };
  const ui = { environments: { list: async () => [recipe] } };
  const result = await pickEnvironment(
    ui,
    async (title, options, config) => {
      assert.equal(title, "Environment");
      assert.deepEqual(
        options.map((o) => o.label),
        ["Default", "Desktop + Blink", recipe.name, "Manage environments ↗"],
      );
      assert.equal(config.initial, "0");
      return undefined;
    },
    current,
  );
  assert.equal(result, current);
});

test("built-ins remain available if saved environments fail to load", async () => {
  const ui = {
    environments: {
      list: async () => {
        throw new Error("offline");
      },
    },
  };
  const result = await pickEnvironment(ui, async (_, options, config) => {
    assert.deepEqual(
      options.map((o) => o.value),
      ["default", "desktop", "retry", "manage"],
    );
    assert.match(config.details[0], /Could not load/);
    return "desktop";
  });
  assert.equal(result.template.system, "desktop");
});

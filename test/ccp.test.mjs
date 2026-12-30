import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { accessToken, resolveOrg, sandboxState } from "../src/ccp.mjs";

async function fixture(t, body) {
  const dir = await mkdtemp(join(tmpdir(), "herdr-ccp-"));
  const path = process.env.PATH;
  t.after(async () => {
    process.env.PATH = path;
    await rm(dir, { recursive: true, force: true });
  });
  await writeFile(
    join(dir, "ccp"),
    `#!/bin/sh
cd "${dir}"
echo "$*" >>calls
${body}
`,
    { mode: 0o700 },
  );
  process.env.PATH = dir;
  return () => readFile(join(dir, "calls"), "utf8");
}

test("uses the current CCP organization and fresh credentials on each request", async (t) => {
  const calls = await fixture(
    t,
    `
case "$*" in
  "org current --json") echo '{"organization_id":"org-one"}' ;;
  "auth print-access-token")
    if [ -f first ]; then echo second; else echo first; > first; fi ;;
  *) exit 1 ;;
esac`,
  );
  assert.equal(await resolveOrg(assert.fail), "org-one");
  assert.equal(await accessToken(), "first");
  assert.equal(await accessToken(), "second");
  assert.equal(
    await calls(),
    "org current --json\nauth print-access-token\nauth print-access-token\n",
  );
});

test("first launch asks before login and saving an organization", async (t) => {
  await fixture(
    t,
    `
case "$*" in
  "org current --json") [ -f saved ] && echo '{"organization_id":"chosen"}' ;;
  "auth print-access-token") exit 1 ;;
  "auth login") > logged_in ;;
  "org use") [ -f logged_in ] && > saved ;;
  *) exit 1 ;;
esac`,
  );
  const prompts = [];
  assert.equal(await resolveOrg((message) => prompts.push(message)), "chosen");
  assert.equal(prompts.length, 2);
  assert.match(prompts[0], /ccp auth login/);
  assert.match(prompts[1], /ccp org use/);
});

test("declining organization selection leaves the CCP default alone", async (t) => {
  const calls = await fixture(
    t,
    `[ "$*" = "auth print-access-token" ] && echo signed-in`,
  );
  await assert.rejects(
    resolveOrg(() => false),
    /cancelled/,
  );
  assert.equal(await calls(), "org current --json\nauth print-access-token\n");
});

test("failed token lookups redact output and honor cancellation", async (t) => {
  await fixture(t, "echo SECRET; echo SECRET >&2; exit 1");
  await assert.rejects(accessToken(), (error) => {
    assert.match(error.message, /ccp auth login/);
    assert.doesNotMatch(error.stack, /SECRET/);
    return true;
  });
  await assert.rejects(accessToken(AbortSignal.abort()), {
    name: "AbortError",
  });
});

test("status reads never wake a paused sandbox and pause requires confirmation", async (t) => {
  const calls = await fixture(t, "echo fake-token");
  const requests = [];
  const responses = [
    Response.json({ status: "running", vm_status: "paused" }),
    new Response(null, { status: 204 }),
    new Response(null, { status: 403 }),
  ];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push([url, init.method]);
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer fake-token");
    return responses.shift();
  });
  const base = "https://api.clusterbase.dev/api/v1/sandboxes/sbx_test";
  await assert.rejects(sandboxState("sbx_test/other"), /Invalid/);
  assert.equal(await sandboxState("sbx_test"), "paused");
  assert.equal(await sandboxState("sbx_test", true), "paused");
  await assert.rejects(sandboxState("sbx_test", true), /not confirmed/);
  assert.deepEqual(requests, [
    [base, "GET"],
    [base + "/pause", "POST"],
    [base + "/pause", "POST"],
  ]);
  assert.equal(await calls(), "auth print-access-token\n".repeat(3));
});

test("active Sandbox records alone do not confirm a running VM", async (t) => {
  await fixture(t, "echo fake-token");
  const records = [
    { status: "running", vm_status: "running" },
    { status: "running", vm_status: "offline" },
    { status: "running" },
    { status: "destroying", vm_status: "paused" },
  ];
  t.mock.method(globalThis, "fetch", async () =>
    Response.json(records.shift()),
  );
  for (const expected of ["running", "offline", "unknown", "destroying"])
    assert.equal(await sandboxState("sbx_test"), expected);
});

test("production sandbox setup and credentials override inherited staging context", async (t) => {
  const previous = process.env.CCP_CONTEXT;
  process.env.CCP_CONTEXT = "staging";
  t.after(() => {
    if (previous === undefined) delete process.env.CCP_CONTEXT;
    else process.env.CCP_CONTEXT = previous;
  });
  await fixture(
    t,
    `
[ "$CCP_CONTEXT" = production ] || exit 1
case "$*" in
  "org current --json") [ -f saved ] && echo '{"organization_id":"production-org"}' ;;
  "auth print-access-token") echo fake-token ;;
  "org use") >saved ;;
esac`,
  );
  assert.equal(await resolveOrg(async () => true), "production-org");
  assert.equal(await accessToken(), "fake-token");
});

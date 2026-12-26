import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { workspaceTrust } from "../src/adapters/workspace-trust.mjs";

async function guest(t, agent, workspace) {
  const home = await mkdtemp(join(tmpdir(), "guest-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const path = join(home, agent === "codex" ? "config.toml" : ".claude.json");
  const script = workspaceTrust(agent, workspace);
  function launch(cwd = workspace) {
    // Simulate the guest's physical working directory without a host mount.
    return spawnSync(
      "python3",
      ["-I", "-c", script.replace("os.getcwd()", JSON.stringify(cwd))],
      {
        env: {
          HOME: home,
          CODEX_HOME: home,
          CLAUDE_CONFIG_DIR: home,
          PATH: process.env.PATH,
        },
        encoding: "utf8",
      },
    );
  }
  return { path, launch };
}
for (const workspace of ["/workspace", "/workspace/project"]) {
  for (const agent of ["codex", "claude"]) {
    test(
      agent + " preserves existing settings and trusts only " + workspace,
      async (t) => {
        const { path, launch } = await guest(t, agent, workspace);
        const previous =
          agent === "codex"
            ? 'model = "other"\n[projects."/other"]\ntrust_level = "untrusted"\n'
            : JSON.stringify({
                theme: "dark",
                projects: {
                  "/other": { hasTrustDialogAccepted: false },
                  [workspace]: { extra: 1 },
                },
              });
        await writeFile(path, previous);
        assert.notEqual(launch("/other").status, 0);
        assert.equal(await readFile(path, "utf8"), previous);
        const first = launch();
        assert.equal(first.status, 0, first.stderr);
        const result = await readFile(path, "utf8");
        if (agent === "codex")
          assert.equal(
            result,
            previous +
              '\n[projects."' +
              workspace +
              '"]\ntrust_level = "trusted"\n',
          );
        else
          assert.deepEqual(JSON.parse(result), {
            theme: "dark",
            projects: {
              "/other": { hasTrustDialogAccepted: false },
              [workspace]: { extra: 1, hasTrustDialogAccepted: true },
            },
          });
        assert.equal(launch().status, 0);
        assert.equal(await readFile(path, "utf8"), result);
      },
    );
  }
}
test("rejects arbitrary guest directories", () => {
  assert.throws(
    () => workspaceTrust("codex", "/workspace/../root"),
    /Unexpected/,
  );
});

test("existing guest trust decisions are preserved", async (t) => {
  for (const agent of ["codex", "claude"]) {
    const { path, launch } = await guest(t, agent, "/workspace");
    const previous =
      agent === "codex"
        ? '[projects."/workspace"]\ntrust_level = "untrusted"\n'
        : JSON.stringify({
            projects: { "/workspace": { hasTrustDialogAccepted: false } },
          });
    await writeFile(path, previous);
    const result = launch();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(await readFile(path, "utf8"), previous);
  }
});

for (const table of [
  'projects = { "/workspace" = { model = "custom" } }\n',
  '[projects."/workspace"] # configured\nmodel = "custom"\n',
  '[projects]\n"/workspace" = { model = "custom" }\n',
]) {
  test(
    "Codex adds trust to existing project settings in " + table.split("\n")[0],
    async (t) => {
      const { path, launch } = await guest(t, "codex", "/workspace");
      const prefix = table.startsWith("projects =")
        ? "# nested\n"
        : '# /workspace\n[projects."/other"]\ntrust_level = "untrusted"\n';
      await writeFile(path, prefix + table);
      const result = launch();
      assert.equal(result.status, 0, result.stderr);
      const text = await readFile(path, "utf8");
      assert.ok(text.startsWith(prefix));
      assert.match(text, /model = "custom"/);
      assert.match(text, /trust_level = "trusted"/);
      assert.equal(launch().status, 0);
      assert.equal(await readFile(path, "utf8"), text);
    },
  );
}

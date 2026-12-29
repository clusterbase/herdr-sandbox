import { resolveOrg } from "../src/ccp.mjs";
import { buildEnvironments, consolePrompt } from "../src/environments.mjs";
import { configure, labels, picker } from "../src/launcher.mjs";
import { screen } from "../src/screen.mjs";
import { gitRoot } from "../src/worktree.mjs";

const workspace = "Offline preview";
const ui = {
  ...screen(workspace),
  workspace,
  preview: true,
  previewGitHubSetup: process.argv.includes("--github-setup"),
  root: gitRoot(process.cwd()),
  environments: {
    async list() {
      return [
        {
          id: "env_demo",
          version: "1",
          kind: 1,
          name: "Web development",
          config: { base: "desktop", startupScript: "node --version" },
        },
        {
          id: "env_test",
          version: "2",
          kind: 1,
          name: "Python tools",
          buildId: "demo",
          requiresBuild: true,
          config: { base: "desktop" },
        },
      ];
    },
  },
};
const values = {};
const action = process.argv[2] || (await picker(ui.choose, ui, values));
if (action === "link") {
  const org = await resolveOrg(() => false);
  await consolePrompt(ui.choose, buildEnvironments(org).consoleUrl, false);
} else if (action === "sessions") console.log("No saved sessions in preview.");
else if (action && ["shell", "cluster", "codex", "claude"].includes(action)) {
  const plan = await configure(
    action,
    ui.choose,
    undefined,
    ui,
    values[action],
  );
  if (plan)
    console.log(
      [
        labels[action],
        plan.environment?.name || "Default",
        plan.github?.repository ||
          (plan.files ? "Copy current worktree" : "Start from scratch"),
      ].join(" · "),
    );
}
console.log("Offline preview finished. No Sandbox created.");

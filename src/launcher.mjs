import { checkGitHub } from "./github.mjs";
import { pickEnvironment } from "./environments.mjs";
import { githubOrigin, snapshot, SyncError } from "./worktree.mjs";
import { hasCodexLogin } from "./adapters/codex.mjs";
import { hasClaudeLogin } from "./adapters/claude-code.mjs";

export const labels = {
  open: "Open Sandbox",
  cluster: "Cluster Build",
  codex: "Codex",
  claude: "Claude Code",
  shell: "Shell",
  sessions: "Resume session",
};
async function edit(field, settings, choose, ui) {
  if (field === "model") {
    const model = await ui.model(settings.model);
    if (model !== undefined) settings.model = model;
  } else {
    const effort = await choose(
      "Reasoning effort",
      ["default", "low", "medium", "high"].map((value) => ({
        value,
        label: value,
      })),
      { initial: settings.effort },
    );
    if (effort) settings.effort = effort === "default" ? undefined : effort;
  }
}

const descriptions = {
  cluster: "Choose a model inside Build",
  codex: "OpenAI coding agent",
  claude: "Anthropic coding agent",
  shell: "Open an interactive terminal",
  sessions: "Reconnect or manage saved sandboxes",
};

export async function picker(choose, ui, values) {
  let initial = values.last;
  for (;;) {
    const options = ["codex", "claude", "cluster", "shell", "sessions"].map((value) => {
      const { model, effort } = values[value] || {};
      const cells = ["cluster", "shell", "sessions"].includes(value)
        ? undefined
        : [model || "default", effort || "default"];
      const hint =
        [model, effort && effort + " effort"].filter(Boolean).join(" · ") ||
        descriptions[value];
      return { value, label: labels[value], cells, hint };
    });
    const result = await choose(
      "Clusterbase Sandbox  /  " + ui.workspace,
      options,
      {
        initial,
        grid: true,
      },
    );
    if (!result || typeof result === "string") return result;
    initial = result.action;
    await edit(result.field, (values[initial] ??= {}), choose, ui);
  }
}
export async function configure(action, choose, template, ui, defaults = {}) {
  const settings = { ...defaults };
  const agent = action !== "shell";
  const configurable = action === "codex" || action === "claude";
  const localAvailable =
    !template &&
    configurable &&
    !!ui.root &&
    (action === "codex" ? await hasCodexLogin() : hasClaudeLogin());
  let environment;
  let copy = !!ui.root && settings.copy !== false;
  const repository = !template && ui.root && githubOrigin(ui.root);
  let github;
  let files;
  let configuring = false;
  for (;;) {
    const canShare = localAvailable && !environment?.recipe;
    let share = canShare && !!settings.share;
    const offer = canShare && settings.share === undefined;
    let login =
      action !== "claude" ? "Device sign-in" : "Sign in inside Sandbox";
    if (offer) login = "Local login available";
    if (share)
      login =
        action === "codex"
          ? "Local Codex login · saved in Sandbox"
          : "Local Claude Code login";
    const summary = [
      ...(github ? [["GitHub", github.repository + " · Read & write"]] : []),
      ...(agent
        ? [
            ...(offer ? [] : [["Login", login]]),
            ["Permissions", "Trust workspace · skip approvals"],
          ]
        : []),
      ...(ui.root ? [] : [["Workspace", "Start from scratch · no upload"]]),
      ...(environment?.desktop
        ? [["Desktop", "Blink · view in local browser"]]
        : []),
      template || environment?.template.name
        ? ["Template", (template || environment.name) + " · expires in 24h"]
        : ["Auto-pause", "15 min idle · no expiry"],
      ui.preview
        ? ["Preview", "Sample environments · no billing"]
        : [
            "Production",
            "Per-second runtime · paused storage billed separately",
          ],
    ];
    const options = configuring
      ? [
          { value: "done", label: "Done" },
          ...(configurable
            ? [
                {
                  value: "model",
                  label: "Model",
                  hint: settings.model || "default",
                },
                {
                  value: "effort",
                  label: "Effort",
                  hint: settings.effort || "default",
                },
              ]
            : []),
          ...(canShare
            ? [{ value: "login", label: "Login", hint: login }]
            : []),
        ]
      : [
          ...(!template && ui.environments
            ? [
                {
                  value: "environment",
                  section: "Settings",
                  label: "Environment",
                  hint: environment?.name ?? "Default",
                },
              ]
            : []),
          ...(configurable
            ? [
                {
                  value: "configure",
                  section:
                    !template && ui.environments ? undefined : "Settings",
                  label: "Configure",
                  hint:
                    (settings.model || "Default model") +
                    (settings.effort
                      ? " · " + settings.effort + " effort"
                      : ""),
                },
              ]
            : []),
          ...(ui.root
            ? [
                {
                  value: "tracked",
                  section: "Workspace",
                  label: (copy ? "● " : "○ ") + "Copy current worktree",
                  hint: "Tracked files + local edits",
                },
                ...(repository && !environment
                  ? [
                      {
                        value: "github",
                        label: (github ? "● " : "○ ") + "Clone from GitHub",
                        hint: github ? "Default branch" : repository,
                      },
                    ]
                  : []),
                {
                  value: "empty",
                  label: (copy || github ? "○ " : "● ") + "Start from scratch",
                  hint: "No project files uploaded",
                },
              ]
            : []),
          ...(copy
            ? [{ value: "review", label: "Review upload", hint: ui.root }]
            : []),
          ...(offer
            ? [
                {
                  value: "local",
                  section: "Launch",
                  label: "Start with local login",
                  hint:
                    action === "codex"
                      ? "Save in Sandbox · renew on resume"
                      : "Share token · remember for worktree",
                },
              ]
            : []),
          {
            value: "new",
            section: offer ? undefined : "Launch",
            label: offer ? "Start with guest sign-in" : "Start Sandbox",
          },
        ];
    const choice = await choose(
      configuring
        ? "Configure · " + labels[action] + " · " + ui.workspace
        : "New Sandbox · " + labels[action] + (template ? " · 24h" : ""),
      options,
      {
        footer: configuring ? undefined : "↑↓ Move   Enter Select   Esc Cancel",
        launch: configuring ? undefined : { workspace: ui.workspace, summary },
        requireFullDetails: !configuring && !!github,
        initial: configuring ? "done" : offer ? "local" : "new",
      },
    );
    if (!choice && !configuring) return;
    if (choice === "environment") {
      const next = await pickEnvironment(ui, choose, environment);
      if (next && github) {
        github = undefined;
        copy = false;
      }
      environment = next;
      continue;
    }
    if (choice === "configure") {
      configuring = true;
      continue;
    }
    if (!choice || choice === "done") {
      configuring = false;
      continue;
    }
    if (choice === "model" || choice === "effort") {
      await edit(choice, settings, choose, ui);
    } else if (choice === "login" && canShare) {
      const auth = await choose(
        "Login · " + labels[action],
        [
          { value: "guest", label: "Sign in inside Sandbox" },
          {
            value: "local",
            label: "Use local login",
            hint: "Remember for this worktree",
          },
        ],
        {
          details: [
            ...(action === "codex"
              ? ["Saved in the Sandbox and renewed on resume when available."]
              : []),
            "Guest programs could use this credential until it expires.",
            "Only share with a trusted workspace.",
          ],
        },
      );
      if (auth) settings.share = share = auth === "local";
    } else if (choice === "github" && repository) {
      if (!(await checkGitHub(repository, choose, ui))) continue;
      github = { repository, access: "write" };
      copy = false;
      files = undefined;
    } else if (choice === "tracked" || choice === "empty") {
      github = undefined;
      copy = choice === "tracked";
      if (!copy) files = undefined;
    } else if (choice === "new" || choice === "review" || choice === "local") {
      if (copy && !files) {
        ui.progress?.("Preparing tracked files…");
        try {
          files = snapshot(ui.root);
        } catch (error) {
          if (!(error instanceof SyncError)) throw error;
          await choose(error.message, [
            { value: "back", label: "Back to setup" },
          ]);
          continue;
        }
      }
      if (choice === "review") {
        await ui.review("Tracked files", files.paths);
        continue;
      }
      if (offer) settings.share = share = choice === "local";
      if (ui.root && !github) settings.copy = copy;
      return { settings, share, files, github, environment };
    }
  }
}

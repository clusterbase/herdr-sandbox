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
  opencode: "OpenCode",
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
  codex: "OpenAI coding agent",
  claude: "Anthropic coding agent",
  opencode: "Choose a provider and model inside OpenCode",
  cluster: "Choose a model inside Build",
  shell: "Open an interactive terminal",
  sessions: "Reconnect or manage saved sandboxes",
};

export function picker(choose, ui, values) {
  const options = Object.entries(descriptions).map(([value, hint]) => ({
    value,
    label: labels[value],
    hint,
  }));
  return choose("Clusterbase Sandbox  /  " + ui.workspace, options, {
    initial: values.last,
    harness: true,
    footer: "↑↓ Move   Enter Select   Esc Cancel",
  });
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
    let login = "Device sign-in";
    if (action === "opencode") login = "Use /connect inside OpenCode";
    if (action === "claude") login = "Sign in inside Sandbox";
    if (offer) login = "Local login available";
    if (share)
      login =
        action === "codex"
          ? "Local Codex login · saved in Sandbox"
          : "Local Claude Code login";
    const summary = [
      ...(github
        ? [
            ["GitHub", github.login + " · personal access"],
            [
              "Shared",
              "Everyone in this Sandbox can use your GitHub permissions",
            ],
            ...(github.repository ? [["Clone", github.repository]] : []),
          ]
        : []),
      ...(agent
        ? [
            ...(offer ? [] : [["Login", login]]),
            [
              "Permissions",
              action === "opencode"
                ? "Auto-approve unless explicitly denied"
                : "Trust workspace · skip approvals",
            ],
          ]
        : []),
      ...(ui.root ? [] : [["Workspace", "Start from scratch · no upload"]]),
      ...(environment?.desktop
        ? [["Desktop", "Blink · view in local browser"]]
        : []),
      template || environment?.template.name
        ? ["Template", (template || environment.name) + " · expires in 24h"]
        : ["Auto-pause", "15 min idle when detached · no expiry"],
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
          ...(!template && !environment
            ? [
                {
                  value: "account",
                  label: "GitHub account",
                  hint: github
                    ? github.login + " · disconnect"
                    : "Off · use personal access",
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
                        label:
                          (github?.repository ? "● " : "○ ") +
                          "Clone from GitHub",
                        hint: github?.repository
                          ? "Default branch"
                          : repository + " · personal access",
                      },
                    ]
                  : []),
                {
                  value: "empty",
                  label:
                    (copy || github?.repository ? "○ " : "● ") +
                    "Start from scratch",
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
    } else if (choice === "account" && !template && !environment) {
      github = github ? undefined : await checkGitHub(choose, ui);
    } else if (choice === "github" && repository && !environment) {
      const account = github || (await checkGitHub(choose, ui));
      if (!account) continue;
      github = { ...account, repository };
      copy = false;
      files = undefined;
    } else if (choice === "tracked" || choice === "empty") {
      if (github) delete github.repository;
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
      if (ui.root && !github?.repository) settings.copy = copy;
      return { settings, share, files, github, environment };
    }
  }
}

import { pickEnvironment } from "./environments.mjs";
import { githubOrigin, snapshot, SyncError } from "./worktree.mjs";
import { hasCodexLogin } from "./adapters/codex.mjs";
import { hasClaudeLogin } from "./adapters/claude-code.mjs";

export const labels = {
  open: "Open Sandbox",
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

export async function picker(choose, ui, values) {
  let initial = values.last;
  for (;;) {
    const options = ["codex", "claude", "shell", "sessions"].map((value) => {
      const { model, effort } = values[value] || {};
      const cells = ["shell", "sessions"].includes(value)
        ? undefined
        : [model || "default", effort || "default"];
      return { value, label: labels[value], cells, hint: cells?.join(" · ") };
    });
    const result = await choose("Clusterbase · " + ui.workspace, options, {
      initial,
      grid: true,
    });
    if (!result || typeof result === "string") return result;
    initial = result.action;
    await edit(result.field, (values[initial] ??= {}), choose, ui);
  }
}
export async function configure(action, choose, template, ui, defaults = {}) {
  const settings = { ...defaults };
  const agent = action !== "shell";
  const localAvailable =
    !template &&
    agent &&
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
      action === "codex" ? "Device sign-in" : "Sign in inside Sandbox";
    if (offer) login = "Local login available";
    if (share)
      login =
        action === "codex"
          ? "Local Codex login · saved in Sandbox"
          : "Local Claude Code login";
    const details = [
      ...(agent
        ? [
            "Model        " +
              (settings.model || "default") +
              (settings.effort ? " · " + settings.effort + " effort" : ""),
            "Login        " + login,
            "Permissions  Trust workspace · skip approvals",
          ]
        : []),
      ...(ui.root ? [] : ["Start from scratch · No project files uploaded"]),
      ...(environment?.desktop
        ? ["Desktop      Blink · view in local browser"]
        : []),
      template || environment?.template.name
        ? "Template     " + (template || environment.name) + " · expires in 24h"
        : "Auto-pause   15 min idle · no expiry",
      ui.preview
        ? "Offline preview · sample environments · no billing"
        : "Production · per-second runtime · paused storage billed separately",
    ];
    const options = configuring
      ? [
          { value: "done", label: "Done" },
          ...(agent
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
                  label: "Environment",
                  hint: environment?.name ?? "Default",
                },
              ]
            : []),
          ...(ui.root
            ? [
                {
                  value: "tracked",
                  label: (copy ? "● " : "○ ") + "Copy current worktree",
                  hint: "Tracked files + local edits",
                },
                ...(repository && !environment
                  ? [
                      {
                        value: "github",
                        label: (github ? "● " : "○ ") + "Clone from GitHub",
                        hint:
                          repository +
                          (github
                            ? github.access === "write"
                              ? " · Read & write"
                              : " · Read only"
                            : ""),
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
          ...(offer
            ? [
                {
                  value: "local",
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
            label: offer ? "Start with guest sign-in" : "Start Sandbox",
          },
          ...(copy
            ? [{ value: "review", label: "Review upload", hint: ui.root }]
            : []),
          ...(agent ? [{ value: "configure", label: "Configure" }] : []),
          { value: "cancel", label: "Cancel" },
        ];
    const choice = await choose(
      (configuring ? "Configure" : "New Sandbox") +
        " · " +
        labels[action] +
        " · " +
        ui.workspace +
        (template ? " · 24h" : ""),
      options,
      {
        details: configuring ? [] : details,
        initial: configuring ? "done" : offer ? "local" : "new",
      },
    );
    if (choice === "cancel" || (!choice && !configuring)) return;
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
      const access = await choose(
        "GitHub access · " + repository,
        [
          { value: "read", label: "Read only", hint: "Clone and fetch" },
          {
            value: "write",
            label: "Read & write",
            hint: "Also push and open pull requests",
          },
          { value: "back", label: "Back" },
        ],
        {
          details: [
            "Clone the default branch without local edits. Requires the Clusterbase GitHub App.",
            "All programs in this Sandbox can use this access. Resume renews it.",
          ],
          initial: "read",
        },
      );
      if (access === "read" || access === "write") {
        const permission = access === "write" ? "read & write" : "read-only";
        const consent = await choose(
          "Share GitHub access?",
          [
            { value: "back", label: "Back" },
            { value: "share", label: "Share " + permission + " access" },
          ],
          {
            initial: "back",
            requireFullDetails: true,
            details: [
              ui.organizationId,
              repository,
              "Organization members can read these files and use this grant.",
              "This includes existing guest sessions. Resume renews access.",
            ],
          },
        );
        if (consent !== "share") continue;
        github = { repository, access, organizationId: ui.organizationId };
        copy = false;
        files = undefined;
      }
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

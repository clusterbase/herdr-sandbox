import { snapshot, SyncError } from "./worktree.mjs";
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
  const canShare =
    !template &&
    agent &&
    !!ui.root &&
    (action === "codex" ? await hasCodexLogin() : hasClaudeLogin());
  let share = canShare && !!settings.share;
  let copy = !!ui.root && settings.copy !== false;
  let files;
  let configuring = false;
  for (;;) {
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
      template
        ? "Template     " + template + " · expires in 24h"
        : "Auto-pause   15 min idle · no expiry",
      "Production · per-second runtime · paused storage billed separately",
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
          ...(ui.root
            ? [
                {
                  value: "tracked",
                  label: (copy ? "● " : "○ ") + "Copy current worktree",
                  hint: "Tracked files + local edits",
                },
                {
                  value: "empty",
                  label: (copy ? "○ " : "● ") + "Start from scratch",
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
    } else if (choice === "tracked" || choice === "empty") {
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
      if (ui.root) settings.copy = copy;
      return { settings, share, files };
    }
  }
}

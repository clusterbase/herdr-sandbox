import { prepareHarness } from "./desktop.mjs";
import { runStartup } from "./environments.mjs";
import { prepareGitHub } from "./github.mjs";
import { syncCodexLogin } from "./adapters/codex.mjs";
import { startAgent } from "./agents.mjs";
import { configure, labels, picker } from "./launcher.mjs";
import { upload, pull, SyncError } from "./worktree.mjs";

export class ChoiceError extends Error {}
export function validateAction(action) {
  if (!Object.hasOwn(labels, action)) throw new ChoiceError("Unknown action.");
}

function startProgram(box, entry, size, share = false) {
  const cwd =
    entry.source || entry.github ? "/workspace/project" : "/workspace";
  if (entry.action === "shell")
    return box.terminals.start("/bin/sh", { ...size, args: ["-i"], cwd });
  return startAgent(box, entry.action, size, share, entry.settings, cwd);
}

export async function selectTerminal(
  client,
  action,
  choose,
  size,
  template,
  saved,
  ui = {},
) {
  validateAction(action);
  ui.workspace = saved.workspace;
  if (action === "sessions") return resume(client, choose, size, saved, ui);
  if (ui.root) {
    const match = (await saved.entries()).find(
      (e) =>
        (e.root ?? e.source?.root) === ui.root &&
        (action === "open" || e.action === action),
    );
    if (match) {
      const result = await resume(client, choose, size, saved, ui, match);
      if (result !== "new") return result;
    }
  }
  const prefs = await saved.preferences?.(ui.root);
  const values = prefs?.values || {};
  if (action === "open") {
    action = await picker(choose, ui, values);
    if (!action) return;
  }
  if (action === "sessions") return resume(client, choose, size, saved, ui);
  ui.title?.(labels[action]);
  const config = await configure(action, choose, template, ui, values[action]);
  if (!config) return;
  const { settings, share, files, github, environment } = config;
  if (environment?.recipe) {
    ui.progress?.("Checking Build environment…");
    await ui.environments.confirm(environment.recipe);
  }
  ui.progress?.("Creating Sandbox…");
  await prefs?.save(action, settings);
  const key = await saved.begin(action, settings, ui.root);
  const entry = { action, settings, key, workspace: saved.workspace };

  let box;
  try {
    if (environment) {
      entry.environment = {
        name: environment.name,
        desktop: environment.desktop,
        ready: false,
      };
      await saved.update(key, { environment: entry.environment });
    }
    if (github) await saved.update(key, { github });
    box = await client.create({
      template:
        environment?.template ??
        (template
          ? { name: template }
          : { system: action === "shell" ? "development" : "coding-agents" }),
      ttlSeconds: template || environment?.template.name ? 86400 : 0,
      idempotencyKey: key,
    });
  } catch (error) {
    if (["not_sent", "rejected"].includes(error.outcome))
      await saved.forget(key);
    throw error;
  }
  try {
    await box.waitUntilRunning();
    if (environment && action !== "shell") {
      ui.progress?.("Preparing " + labels[action] + "…");
      await prepareHarness(box, action);
    }
    if (github) {
      ui.progress?.("Cloning " + github.repository + "…");
      entry.github = await prepareGitHub(
        box,
        { ...entry, github },
        { initial: true },
      );
      await saved.update(key, { github: entry.github });
    }
    if (files) {
      ui.progress?.(
        "Sandbox ready · copying " + files.paths.length + " files…",
      );
      await upload(box, files.data);
      entry.source = files.source;
      await saved.update(key, { source: entry.source });
    }
    if (environment) {
      if (environment.recipe?.config.startupScript) {
        ui.progress?.("Running startup script…");
        await runStartup(box, environment.recipe.config);
      }
      entry.environment.ready = true;
      await saved.update(key, { environment: entry.environment });
    }
    if (action === "codex" && share && !template) {
      const codexLogin = await syncCodexLogin(box, size);
      if (codexLogin) {
        entry.codexLogin = codexLogin;
        entry.checkoutId = prefs.checkoutId;
        await saved.update(key, { codexLogin, checkoutId: entry.checkoutId });
      }
    }
    ui.progress?.("Sandbox ready · starting " + labels[action] + "…");
    return {
      terminal: await startProgram(box, entry, size, share),
      box,
      entry,
    };
  } catch (error) {
    // Only discard a failed new machine before any user work has been uploaded.
    if (
      (github && !entry.github) ||
      (environment &&
        !entry.environment.ready &&
        !entry.source &&
        !environment.recipe?.config.startupScript)
    ) {
      const result = await box.delete().catch(() => null);
      if (["deleted", "destroying"].includes(result?.status)) {
        await saved.forget(key);
        throw error;
      }
    }
    console.error(
      "Sandbox created. Open Resume session to reconnect or delete it.",
    );
    throw error;
  }
}

async function remove({ box, entry }, choose, saved) {
  const confirm = await choose(
    "Permanently delete this Sandbox and all its files?",
    [
      { value: "back", label: "Keep Sandbox" },
      { value: "delete", label: "Delete permanently" },
    ],
  );
  if (confirm !== "delete") return false;
  const result = await box.delete();
  if (result.status === "deleted") await saved.forget(entry.key);
  console.log(
    result.status === "deleted" ? "Sandbox deleted." : "Deletion requested.",
  );
  return true;
}

function management(entry, paused = false) {
  return [
    ...(entry.source
      ? [
          {
            value: "pull",
            key: "p",
            label: "Pull changes",
            hint: "Review changes to " + entry.source.root,
          },
        ]
      : []),
    ...(paused
      ? []
      : [
          {
            value: "pause",
            key: "s",
            label: "Pause Sandbox",
            hint: "Preserve files and processes",
          },
        ]),
    {
      value: "delete",
      key: "d",
      label: "Delete Sandbox",
      hint: "Permanently remove files",
    },
  ];
}

async function pullChanges({ box, entry }, choose, saved, ui) {
  try {
    const previous = entry.source.tree;
    const message = await pull(box, entry.source, choose, ui.review);
    if (entry.source.tree !== previous)
      await saved.update(entry.key, { source: entry.source });
    await choose(message, [{ value: "back", label: "Continue" }]);
  } catch (error) {
    if (!(error instanceof SyncError)) throw error;
    await choose(error.message, [{ value: "back", label: "Back" }]);
  }
}

function title(entry) {
  const { github } = entry;
  const name = github
    ? github.repository +
      (github.access === "write" ? " · read & write" : " · read only")
    : entry.workspace;
  return (
    labels[entry.action] +
    " · " +
    name +
    (entry.environment ? " · " + entry.environment.name : "")
  );
}

async function pause(box, choose, ui) {
  ui.progress?.("Pausing Sandbox…");
  try {
    await ui.state(box.id, true);
    return true;
  } catch {
    await choose("Pause unconfirmed. Check status before retrying.", [
      { value: "back", label: "Back" },
    ]);
    return false;
  }
}

export async function finish(session, choose, saved, ui = {}, detached = true) {
  const { entry, box } = session;
  for (;;) {
    const operation = await choose(
      title(entry) + " · Sandbox still running",
      [
        ...management(entry),
        {
          value: "leave",
          key: "l",
          label: "Leave running",
          hint: "Reconnect from Resume session",
        },
      ],
      {
        initial: detached ? "leave" : "pause",
        details: ["Paused storage is billed separately."],
        footer: "↑↓ Move   Letter Jump   Enter Select   Esc Leave running",
      },
    );
    if (operation === "pull") await pullChanges(session, choose, saved, ui);
    else if (operation === "pause") {
      if (await pause(box, choose, ui)) return;
    } else if (operation === "delete") {
      if (await remove(session, choose, saved)) return;
    } else return;
  }
}

async function renewLogin(entry, saved, box, size) {
  if (entry.action !== "codex" || !entry.codexLogin || !entry.checkoutId)
    return;
  try {
    const prefs = await saved.preferences(entry.root);
    if (prefs.checkoutId !== entry.checkoutId || !prefs.values.codex?.share)
      return;
    const codexLogin = await syncCodexLogin(box, size, entry.codexLogin);
    if (codexLogin) await saved.update(entry.key, { codexLogin });
  } catch {
    console.error(
      "Could not renew Codex login. Reconnecting with guest credentials.",
    );
  }
}

async function resume(client, choose, size, saved, ui, direct) {
  for (;;) {
    const entries = direct ? [direct] : await saved.entries();
    if (!entries.length) {
      await choose(
        "No saved sessions here. Start Codex, Claude Code or Shell first.",
        [{ value: "close", label: "Close" }],
      );
      return;
    }
    const key =
      direct?.key ??
      (await choose(
        "Your Herdr Sandboxes",
        entries.map((e) => ({
          value: e.key,
          label: title(e) + " · " + new Date(e.created).toLocaleString(),
        })),
      ));
    const entry = entries.find((e) => e.key === key);
    if (!entry) return;
    let box;
    try {
      box = await client.getByKey(key);
    } catch (error) {
      if (error.code !== "not_found") throw error;
    }
    // Lookup can miss a pending create or a key owned by another account.
    // Only a confirmed deletion makes it safe to erase recovery state.
    const status = box?.initial.status;
    if (!box || status === "deleted" || status === "destroying") {
      if (status === "deleted") await saved.forget(key);
      if (!direct && status === "deleted") continue;
      const reason = !box
        ? "Session unavailable or still starting"
        : status === "destroying"
          ? "Deletion in progress"
          : "Sandbox deleted";
      if (direct) {
        const next = await choose(reason, [
          { value: "new", label: "Start new Sandbox" },
          { value: "other", label: "Other sessions" },
          { value: "back", label: "Back" },
        ]);
        if (next === "new") return "new";
        if (next !== "other") return;
        direct = undefined;
      } else {
        await choose(reason, [{ value: "back", label: "Back" }]);
      }
      continue;
    }
    const state = ui.state
      ? await ui.state(box.id).catch(() => "unknown")
      : box.initial.status;
    const incomplete =
      (entry.environment && !entry.environment.ready) ||
      (entry.github && !entry.github.repositoryId);
    const operation = await choose(title(entry) + " · " + state, [
      {
        value: "resume",
        label: incomplete ? "Open recovery shell" : "Resume",
        hint: "May wake the Sandbox and restart billing",
      },
      ...(direct ? [{ value: "new", label: "Start new Sandbox" }] : []),
      ...(state === "paused"
        ? []
        : [
            {
              value: "stop",
              label: "Stop terminal",
              hint: "Keeps files · may wake the Sandbox",
            },
          ]),
      ...management(entry, state === "paused"),
      ...(direct ? [{ value: "other", label: "Other sessions" }] : []),
      { value: "back", label: "Back" },
    ]);
    if (operation === "new") return "new";
    if (operation === "other") {
      direct = undefined;
      continue;
    }
    if (operation === "pause") {
      if (await pause(box, choose, ui)) return;
      continue;
    }
    if (direct && (!operation || operation === "back")) return;
    const session = { box, entry };
    if (operation === "delete") {
      if (await remove(session, choose, saved)) return;
      continue;
    }
    if (operation === "pull") {
      await pullChanges(session, choose, saved, ui);
      continue;
    }
    if (operation !== "resume" && operation !== "stop") continue;
    if (box.initial.status === "creating") await box.waitUntilRunning();
    const ids = await box.terminals.list();
    if (operation === "resume") {
      const id = await pick(ids, choose);
      if (ids.length && !id) continue;
      if (incomplete) {
        ui.title?.(labels.shell);
        return {
          ...session,
          skipRenewal: true,
          attached: Boolean(id),
          terminal: id
            ? await box.terminals.attach(id)
            : await startProgram(box, { action: "shell" }, size),
        };
      }
      if (!id && !entry.github && entry.settings?.copy && !entry.source) {
        await choose("Workspace upload incomplete. Start a new Sandbox.", [
          { value: "back", label: "Back" },
        ]);
        continue;
      }
      if (entry.github) {
        ui.progress?.("Renewing access to " + entry.github.repository + "…");
        try {
          await prepareGitHub(box, entry);
        } catch {
          const recover = await choose(
            "GitHub access could not be renewed",
            [
              { value: "back", label: "Back" },
              { value: "recover", label: "Continue without renewal" },
            ],
            {
              initial: "back",
              details: [
                "Existing grants may still work until expiry.",
                "Your files stay in the Sandbox. Resume later to retry.",
              ],
            },
          );
          if (recover !== "recover") continue;
          session.skipRenewal = true;
        }
      }
      await renewLogin(entry, saved, box, size);
      ui.title?.(labels[entry.action]);
      return {
        ...session,
        attached: Boolean(id),
        terminal: id
          ? await box.terminals.attach(id)
          : await startProgram(box, entry, size),
      };
    }
    if (!ids.length) {
      await choose("No running terminals.", [{ value: "back", label: "Back" }]);
      continue;
    }
    const id = await pick(ids, choose);
    if (!id) continue;
    const confirm = await choose(
      "Stop this terminal? The Sandbox remains billable.",
      [
        { value: "back", label: "Keep running" },
        { value: "stop", label: "Stop terminal" },
      ],
    );
    if (confirm === "stop") await box.terminals.terminate(id);
  }
}
function pick(ids, choose) {
  return ids.length <= 1
    ? ids[0]
    : choose(
        "Choose a terminal",
        ids.map((value, i) => ({ value, label: "Terminal " + (i + 1) })),
      );
}

import { startAgent } from "./agents.mjs";
import { configure, labels } from "./launcher.mjs";
import { upload, pull, SyncError } from "./worktree.mjs";

export class ChoiceError extends Error {}
export function validateAction(action) {
  if (!Object.hasOwn(labels, action)) throw new ChoiceError("Unknown action.");
}

function startProgram(box, entry, size, share = false) {
  const cwd = entry.source ? "/workspace/project" : "/workspace";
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
  if (action === "open") {
    action = await choose(
      "Choose a harness",
      ["codex", "claude", "shell", "sessions"].map((value) => ({
        value,
        label: labels[value],
      })),
    );
    if (!action) return;
  }
  if (action === "sessions") return resume(client, choose, size, saved, ui);
  ui.title?.(labels[action]);
  const config = await configure(action, choose, template, ui);
  if (!config) return;
  const { settings, share, files } = config;
  console.log("Starting " + labels[action] + "…");
  const key = await saved.begin(action, settings);
  const entry = { action, settings, key, workspace: saved.workspace };
  let box;
  try {
    box = await client.create({
      template: template
        ? { name: template }
        : { system: action === "shell" ? "development" : "coding-agents" },
      ttlSeconds: template ? 86400 : 0,
      idempotencyKey: key,
    });
  } catch (error) {
    if (["not_sent", "rejected"].includes(error.outcome))
      await saved.forget(key);
    throw error;
  }
  try {
    await box.waitUntilRunning();
    if (files) {
      console.log("Copying worktree…");
      await upload(box, files.data);
      entry.source = files.source;
      await saved.saveSource(key, entry.source);
    }
    return {
      terminal: await startProgram(box, entry, size, share),
      box,
      entry,
    };
  } catch (error) {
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

function management(entry) {
  return [
    ...(entry.source
      ? [
          {
            value: "pull",
            label: "Pull changes",
            hint: "Review changes to " + entry.source.root,
          },
        ]
      : []),
    { value: "delete", label: "Delete Sandbox and its files" },
  ];
}

async function pullChanges({ box, entry }, choose, saved) {
  try {
    const previous = entry.source.tree;
    const message = await pull(box, entry.source, choose);
    if (entry.source.tree !== previous)
      await saved.saveSource(entry.key, entry.source);
    console.log(message);
  } catch (error) {
    if (!(error instanceof SyncError)) throw error;
    console.log(error.message);
  }
}

function title(entry) {
  return labels[entry.action] + " · " + entry.workspace;
}

export async function finish(session, choose, saved) {
  const { entry } = session;
  for (;;) {
    const operation = await choose(title(entry) + " · Sandbox still running", [
      {
        value: "leave",
        label: "Leave running",
        hint: "Reconnect from Resume session",
      },
      ...management(entry),
    ]);
    if (operation === "pull") await pullChanges(session, choose, saved);
    else if (operation === "delete") {
      if (await remove(session, choose, saved)) return;
    } else return;
  }
}

async function resume(client, choose, size, saved, ui) {
  for (;;) {
    const entries = await saved.entries();
    if (!entries.length) {
      await choose(
        "No saved sessions here. Start Codex, Claude Code or Shell first.",
        [{ value: "close", label: "Close" }],
      );
      return;
    }
    const key = await choose(
      "Your Herdr Sandboxes",
      entries.map((entry) => ({
        value: entry.key,
        label: title(entry) + " · " + new Date(entry.created).toLocaleString(),
      })),
    );
    const entry = entries.find((e) => e.key === key);
    if (!entry) return;
    let box;
    try {
      box = await client.getByKey(key);
    } catch (error) {
      if (error.code !== "not_found") throw error;
    }
    if (!box || box.initial.status === "deleted") {
      await saved.forget(key);
      console.log("This Sandbox is gone.");
      continue;
    }
    if (box.initial.status === "destroying") {
      await choose("Deletion in progress.", [{ value: "back", label: "Back" }]);
      continue;
    }
    const operation = await choose(title(entry), [
      {
        value: "resume",
        label: "Resume",
        hint: "May wake the Sandbox and restart billing",
      },
      {
        value: "stop",
        label: "Stop terminal",
        hint: "Keeps files · may wake the Sandbox",
      },
      ...management(entry),
      { value: "back", label: "Back" },
    ]);
    const session = { box, entry };
    if (operation === "delete") {
      if (await remove(session, choose, saved)) return;
      continue;
    }
    if (operation === "pull") {
      await pullChanges(session, choose, saved);
      continue;
    }
    if (operation !== "resume" && operation !== "stop") continue;
    if (box.initial.status === "creating") await box.waitUntilRunning();
    const ids = await box.terminals.list();
    if (operation === "resume") {
      const id = await pick(ids, choose);
      if (ids.length && !id) continue;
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

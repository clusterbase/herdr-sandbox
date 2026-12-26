import { startAgent } from "./agents.mjs";

export class ChoiceError extends Error {}
export const labels = {
  codex: "Codex",
  claude: "Claude Code",
  shell: "Shell",
  sessions: "Resume session",
};

export function validateAction(action) {
  if (!Object.hasOwn(labels, action)) throw new ChoiceError("Unknown action.");
}

function startProgram(box, action, size, share) {
  if (action === "shell")
    return box.terminals.start("/bin/sh", {
      ...size,
      args: ["-i"],
      cwd: "/workspace",
    });
  return startAgent(box, action, size, share);
}

export async function selectTerminal(
  client,
  action,
  choose,
  size,
  template,
  saved,
) {
  validateAction(action);
  if (action === "sessions") return resume(client, choose, size, saved);
  const label = labels[action];
  const options = [
    {
      value: "new",
      label:
        `Start ${label}` +
        (action === "codex" && !template ? " · device sign-in" : ""),
    },
  ];
  if (action === "codex" && !template)
    options.push({
      value: "share",
      label: "Start with local Codex login",
      hint: "Guest programs can use your login until it expires",
    });
  options.push({ value: "cancel", label: "Cancel" });
  const choice = await choose(
    `New ${template || "Sandbox"} · ${template ? "expires in 24h" : "no expiry"}\nRuntime billed per second · paused storage billed separately`,
    options,
  );
  if (
    choice !== "new" &&
    !(choice === "share" && action === "codex" && !template)
  )
    return;
  console.log(`Starting ${label}…`);
  const idempotencyKey = await saved.begin(action);
  let box;
  try {
    box = await client.create({
      template: template
        ? { name: template }
        : { system: action === "shell" ? "development" : "coding-agents" },
      ttlSeconds: template ? 86400 : 0,
      idempotencyKey,
    });
  } catch (error) {
    if (["not_sent", "rejected"].includes(error.outcome))
      await saved.forget(idempotencyKey);
    throw error;
  }
  try {
    await box.waitUntilRunning();
    return await startProgram(box, action, size, choice === "share");
  } catch (error) {
    console.error(
      "Sandbox created. Open Resume session to reconnect or delete it.",
    );
    throw error;
  }
}

async function resume(client, choose, size, saved) {
  while (true) {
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
      entries.map(({ action, workspace, created, key }) => ({
        value: key,
        label: `${labels[action]} · ${workspace} · ${new Date(created).toLocaleString()}`,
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
    const operation = await choose(
      `${labels[entry.action]} · ${entry.workspace}`,
      [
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
        { value: "delete", label: "Delete Sandbox and its files" },
        { value: "back", label: "Back" },
      ],
    );
    if (operation === "delete") {
      const confirm = await choose(
        "Permanently delete this Sandbox and all its files?",
        [
          { value: "back", label: "Keep Sandbox" },
          { value: "delete", label: "Delete permanently" },
        ],
      );
      if (confirm !== "delete") continue;
      const result = await box.delete();
      if (result.status === "deleted") await saved.forget(key);
      console.log(
        result.status === "deleted"
          ? "Sandbox deleted."
          : "Deletion requested.",
      );
      return;
    }
    if (operation !== "resume" && operation !== "stop") continue;
    if (box.initial.status === "creating") await box.waitUntilRunning();
    const ids = await box.terminals.list();
    if (!ids.length && operation === "stop") {
      await choose("No running terminals.", [{ value: "back", label: "Back" }]);
      continue;
    }
    if (!ids.length) return startProgram(box, entry.action, size, false);
    const id =
      ids.length === 1
        ? ids[0]
        : await choose(
            "Choose a terminal",
            ids.map((value, i) => ({ value, label: `Terminal ${i + 1}` })),
          );
    if (!id) continue;
    if (operation === "resume") return box.terminals.attach(id);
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

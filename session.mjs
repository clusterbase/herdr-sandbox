import { startAgent } from "./agents.mjs";
import { randomUUID } from "node:crypto";

export class ChoiceError extends Error {}

export function validateAction(action) {
  if (!["shell", "claude", "codex", "sessions"].includes(action))
    throw new ChoiceError("Unknown action.");
}

async function pick(items, prompt, ask, allowNew) {
  items.forEach((name, i) => console.log(`  ${i + 1}  ${name}`));
  if (!allowNew && !items.length)
    throw new ChoiceError("Nothing available to attach.");
  const reply = (await ask(prompt)).trim();
  if (allowNew && reply === "new") return -1;
  if (!/^[1-9]\d*$/.test(reply) || Number(reply) > items.length)
    throw new ChoiceError("Selection cancelled.");
  return Number(reply) - 1;
}

export async function selectTerminal(client, action, ask, size, template) {
  const attach = action === "sessions";
  validateAction(action);
  const available = (await client.list()).filter(
    (s) => s.initial.status === "running",
  );
  const index = await pick(
    available.map((s) => s.id),
    attach
      ? "Sandbox number (listing can wake it): "
      : "Sandbox number or new for a billable one-hour Sandbox: ",
    ask,
    !attach,
  );
  let sandbox = available[index];
  if (index === -1) {
    const idempotencyKey = randomUUID();
    console.log(`Creation key ${idempotencyKey}`);
    sandbox = await client.create({
      template: template
        ? { name: template }
        : { system: action === "shell" ? "development" : "coding-agents" },
      ttlSeconds: 3600,
      idempotencyKey,
    });
    console.log(
      `Created ${sandbox.id}. Detaching keeps the Sandbox until expiry.`,
    );
    await sandbox.waitUntilRunning();
  }
  if (attach) {
    const ids = await sandbox.terminals.list();
    const selected = await pick(ids, "Terminal number: ", ask, false);
    const id = ids[selected];
    const operation = await ask(
      "Enter to attach, or type kill to terminate this session: ",
    );
    if (operation === "kill") {
      await sandbox.terminals.terminate(id);
      console.log("Terminal terminated.");
      return;
    }
    if (operation !== "") throw new ChoiceError("Selection cancelled.");
    return sandbox.terminals.attach(id);
  }
  if (action !== "shell")
    return startAgent(sandbox, action, size, ask, index === -1 && !template);
  return sandbox.terminals.start("/bin/sh", {
    ...size,
    args: ["-i"],
    cwd: "/workspace",
  });
}

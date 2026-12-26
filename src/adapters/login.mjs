import { startInShell } from "./agent-shell.mjs";

export async function launchWithLogin(
  box,
  options,
  label,
  bootstrap,
  args,
  data,
) {
  // Use one iterator across the private handshake and the interactive bridge.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let terminal;
  try {
    terminal = await startInShell(
      box,
      { ...options, signal: controller.signal },
      label,
      "/usr/bin/python3",
      ["-I", "-c", bootstrap, ...args],
    );
    const events = terminal[Symbol.asyncIterator]();
    let ready = "";
    while (ready !== "READY\n") {
      const { value } = await events.next();
      if (value?.type !== "output") throw new Error("Login setup failed.");
      ready += Buffer.from(value.data).toString();
      if (!"READY\n".startsWith(ready))
        throw new Error("Unexpected login prompt.");
    }
    await terminal.write(data);
    return { ...terminal, [Symbol.asyncIterator]: () => events };
  } catch {
    terminal?.detach();
    throw new Error("Login setup failed.");
  } finally {
    clearTimeout(timer);
    data.fill(0);
  }
}

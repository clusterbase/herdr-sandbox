import { startInShell } from "./agent-shell.mjs";

export const receiveLogin = String.raw`
import os, signal, sys, termios, tty
old = termios.tcgetattr(0)
try:
    tty.setraw(0)
    signal.alarm(20)
    os.write(1, b"READY\n")
    data = sys.stdin.buffer.readline(32769)
    signal.alarm(0)
    if not data.endswith(b"\n") or len(data) > 32768:
        sys.exit(1)
finally:
    termios.tcsetattr(0, termios.TCSANOW, old)
`;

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
      ["-I", "-c", receiveLogin + bootstrap, ...args],
    );
    const events = await sendLogin(terminal, data);
    if (!events) throw new Error("Login setup failed.");
    return { ...terminal, [Symbol.asyncIterator]: () => events };
  } catch {
    terminal?.detach();
    throw new Error("Login setup failed.");
  } finally {
    clearTimeout(timer);
    data.fill(0);
  }
}

export async function sendLogin(terminal, data) {
  const events = terminal[Symbol.asyncIterator]();
  let ready = "";
  while (ready !== "READY\n") {
    const { value } = await events.next();
    if (!ready && value?.type === "exit" && value.exitCode === 3) return;
    if (value?.type !== "output") throw new Error("Login setup failed.");
    ready += Buffer.from(value.data).toString();
    if (!"READY\n".startsWith(ready))
      throw new Error("Login setup failed. Unexpected login prompt.");
  }
  await terminal.write(data);
  return events;
}

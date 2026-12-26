import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// Only the fresh, standard coding-agents image runs this bootstrap. No credential
// goes through the workspace, shell arguments, Herdr environment or scrollback.
const bootstrap = String.raw`
import os, signal, subprocess, sys, tempfile, termios, tty
with tempfile.TemporaryDirectory(dir="/dev/shm", prefix="codex-") as home:
    path = os.path.join(home, "auth.json")
    old = termios.tcgetattr(0)
    try:
        tty.setraw(0)
        signal.alarm(20)
        os.write(1, b"READY\n")
        data = sys.stdin.buffer.readline(32769)
        signal.alarm(0)
        if len(data) > 32768 or not data.endswith(b"\n"):
            sys.exit(1)
        with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
            f.write(data)
    finally:
        termios.tcsetattr(0, termios.TCSANOW, old)
    os.environ["CODEX_HOME"] = home
    sys.exit(subprocess.call(["codex"]))
`;

async function readSession(file) {
  const handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.size > 65536)
      return;
    const auth = JSON.parse(await handle.readFile("utf8"));
    if (auth.auth_mode !== "chatgpt") return;
    const { access_token, id_token, account_id } = auth.tokens;
    if (
      ![access_token, id_token, account_id].every(
        (v) => typeof v === "string" && v,
      )
    )
      return;
    // This is an expiry hint only. The provider authenticates the session.
    const claims = JSON.parse(
      Buffer.from(access_token.split(".")[1], "base64url"),
    );
    if (
      !Number.isFinite(claims.exp) ||
      claims.exp * 1000 <= Date.now() + 60_000
    )
      return;
    const data = Buffer.from(
      JSON.stringify({
        auth_mode: "chatgpt",
        tokens: { access_token, id_token, account_id, refresh_token: "" },
        last_refresh: auth.last_refresh,
      }) + "\n",
    );
    if (data.length <= 32768) return data;
  } finally {
    await handle.close();
  }
}

export async function startWithSession(box, options, ask) {
  const reply = await ask(
    `Share your local Codex login with ${box.id}? Guest programs can use it until expiry.\n` +
      "Type yes to share, or press Enter for device sign-in: ",
  );
  if (reply.trim().toLowerCase() !== "yes") return;
  const home = process.env.CODEX_HOME || join(homedir(), ".codex");
  const data = await readSession(join(home, "auth.json")).catch(
    () => undefined,
  );
  if (!data) {
    console.log("No usable file-based ChatGPT login. Starting device sign-in.");
    return;
  }

  // Use one iterator across the private handshake and the interactive bridge.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  let terminal;
  try {
    terminal = await box.terminals.start("/usr/bin/python3", {
      ...options,
      args: ["-I", "-c", bootstrap],
      signal: controller.signal,
    });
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

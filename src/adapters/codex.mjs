import { guestCodexHome, workspaceTrust } from "./workspace-trust.mjs";
import { receiveLogin, sendLogin } from "./login.mjs";
import { startInShell } from "./agent-shell.mjs";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

const renewalWindowMs = 60_000;
const digest = (value) => createHash("sha256").update(value).digest("hex");

// Only replace the exact login we installed. Exit before READY if the user
// logged out, changed accounts or installed their own guest credentials.
const install = String.raw`
import hashlib, os, sys, tempfile
from pathlib import Path
${guestCodexHome}
if not home.is_absolute() or home.resolve() != home or Path("/workspace") in (home, *home.parents):
    sys.exit(1)
home.mkdir(mode=0o700, parents=True, exist_ok=True)
path = home / "auth.json"
def unchanged():
    if path.is_symlink():
        return False
    if not sys.argv[1]:
        return not path.exists()
    return (path.is_file() and path.stat().st_size <= 32768 and
            hashlib.sha256(path.read_bytes()).hexdigest() == sys.argv[1])
if not unchanged():
    sys.exit(3)
${receiveLogin}
with tempfile.NamedTemporaryFile(dir=home, delete=False) as f:
    f.write(data)
try:
    if not unchanged():
        sys.exit(3)
    os.replace(f.name, path)
finally:
    Path(f.name).unlink(missing_ok=True)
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
      claims.exp * 1000 <= Date.now() + renewalWindowMs
    )
      return;
    const data = Buffer.from(
      JSON.stringify({
        auth_mode: "chatgpt",
        tokens: { access_token, id_token, account_id, refresh_token: "" },
        last_refresh: auth.last_refresh,
      }) + "\n",
    );
    if (data.length <= 32768)
      return { data, account: digest(account_id), expires: claims.exp * 1000 };
    data.fill(0);
  } finally {
    await handle.close();
  }
}

function localLogin() {
  const home = process.env.CODEX_HOME || join(homedir(), ".codex");
  return readSession(join(home, "auth.json")).catch(() => undefined);
}

export async function hasCodexLogin() {
  const login = await localLogin();
  login?.data.fill(0);
  return !!login;
}

// The transfer gets its own short-lived PTY, never the attached agent or shell.
export async function syncCodexLogin(box, size, previous) {
  if (previous && previous.expires > Date.now() + renewalWindowMs) return;
  const login = await localLogin();
  if (!login) return;
  const { data, account, expires } = login;
  let terminal;
  try {
    if (
      previous &&
      (previous.account !== account || previous.expires >= expires)
    )
      return;
    terminal = await box.terminals.start("/usr/bin/python3", {
      ...size,
      cwd: "/",
      args: ["-I", "-c", install, previous?.fingerprint ?? ""],
      signal: AbortSignal.timeout(15000),
    });
    const events = await sendLogin(terminal, data);
    if (!events) return;
    const { value } = await events.next();
    if (value?.type === "exit" && value.exitCode === 3) return;
    if (value?.type !== "exit" || value.exitCode !== 0)
      throw new Error("Codex login write failed.");
    return { account, expires, fingerprint: digest(data) };
  } finally {
    terminal?.detach();
    data.fill(0);
  }
}

export function startCodex(box, options, { model, effort }) {
  const trust = workspaceTrust("codex", options.cwd);
  const args = ["--dangerously-bypass-approvals-and-sandbox"];
  if (model) args.push("--model", model);
  if (effort) args.push("-c", 'model_reasoning_effort="' + effort + '"');

  return startInShell(box, { ...options, trust }, "Codex", "codex", args);
}

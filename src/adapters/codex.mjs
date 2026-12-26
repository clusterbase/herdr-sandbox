import { launchWithLogin } from "./login.mjs";
import { startInShell } from "./agent-shell.mjs";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

// Only the fresh, standard coding-agents image runs this bootstrap. No credential
// goes through the workspace, shell arguments, Herdr environment or scrollback.
const bootstrap = String.raw`
import subprocess, tempfile
with tempfile.TemporaryDirectory(dir="/dev/shm", prefix="codex-") as home:
    path = os.path.join(home, "auth.json")
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
        f.write(data)
    os.environ["CODEX_HOME"] = home
    sys.exit(subprocess.call(["codex", *sys.argv[1:]]))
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

function localLogin() {
  const home = process.env.CODEX_HOME || join(homedir(), ".codex");
  return readSession(join(home, "auth.json")).catch(() => undefined);
}

export async function hasCodexLogin() {
  const data = await localLogin();
  data?.fill(0);
  return !!data;
}

export async function startCodex(box, options, { model, effort }, share) {
  const args = ["--dangerously-bypass-approvals-and-sandbox"];
  if (model) args.push("--model", model);
  if (effort) args.push("-c", 'model_reasoning_effort="' + effort + '"');

  if (share) {
    const data = await localLogin();
    if (data)
      return launchWithLogin(box, options, "Codex", bootstrap, args, data);
    console.log("No usable file-based ChatGPT login. Starting device sign-in.");
  }
  return startInShell(box, options, "Codex", "codex", args);
}

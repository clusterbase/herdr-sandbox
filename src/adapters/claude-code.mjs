import { startInShell } from "./agent-shell.mjs";
import { launchWithLogin } from "./login.mjs";

export function hasClaudeLogin() {
  return /^[!-~]{1,32767}$/.test(process.env.CLAUDE_CODE_OAUTH_TOKEN || "");
}

const bootstrap = String.raw`
os.environ["CLAUDE_CODE_OAUTH_TOKEN"] = data[:-1].decode("ascii")
os.execvp("claude", ["claude", *sys.argv[1:]])
`;

export function startClaudeCode(box, options, { model, effort }, share) {
  const args = ["--dangerously-skip-permissions"];
  if (model) args.push("--model", model);
  if (effort) args.push("--effort", effort);
  if (share && hasClaudeLogin()) {
    const data = Buffer.from(process.env.CLAUDE_CODE_OAUTH_TOKEN + "\n");
    return launchWithLogin(box, options, "Claude Code", bootstrap, args, data);
  }
  return startInShell(box, options, "Claude Code", "claude", args);
}

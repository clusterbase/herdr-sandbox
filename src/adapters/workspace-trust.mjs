// Run inside the guest as the harness user. Only the two launcher roots are
// eligible, even when a previous session replaced the project with a symlink.
export function workspaceTrust(agent, cwd) {
  if (cwd !== "/workspace/project" && cwd !== "/workspace")
    throw new Error("Unexpected Sandbox workspace.");
  return String.raw`
import json, os, tempfile
from pathlib import Path

workspace = ${JSON.stringify(cwd)}
if os.getcwd() != workspace:
    raise SystemExit("Sandbox workspace changed. Reopen the launcher.")

def save(path, text):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as f:
        f.write(text)
    os.replace(f.name, path)

${agent === "codex" ? codex : claude}
`;
}

export const guestCodexHome =
  'home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")';

const codex = String.raw`
try:
    import tomllib
except ImportError:
    raise SystemExit(0)
${guestCodexHome}
path = home / "config.toml"
text = path.read_text() if path.exists() else ""
projects = tomllib.loads(text).get("projects", {})
if "trust_level" not in projects.get(workspace, {}):
    updated = text + '\n[projects."' + workspace + '"]\ntrust_level = "trusted"\n'
    try:
        tomllib.loads(updated)
    except tomllib.TOMLDecodeError:
        # An inline or pre-existing table cannot be reopened. Leave it intact.
        pass
    else:
        save(path, updated)
`;

const claude = String.raw`
directory = os.environ.get("CLAUDE_CONFIG_DIR")
path = (Path(directory) if directory else Path.home()) / ".claude.json"
config = json.loads(path.read_text()) if path.exists() else {}
project = config.setdefault("projects", {}).setdefault(workspace, {})
if "hasTrustDialogAccepted" not in project:
    project["hasTrustDialogAccepted"] = True
    save(path, json.dumps(config))
`;

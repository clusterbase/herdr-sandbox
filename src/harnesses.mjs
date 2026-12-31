// Picker order and launch defaults. Codex and Claude build their own arguments.
export const harnesses = {
  codex: { label: "Codex", hint: "OpenAI coding agent" },
  claude: {
    label: "Claude Code",
    hint: "Anthropic coding agent",
    login: "Sign in inside Sandbox",
  },
  opencode: {
    label: "OpenCode",
    hint: "Choose a provider and model inside OpenCode",
    login: "Use /connect inside OpenCode",
    permissions: "Auto-approve unless explicitly denied",
    command: ["env", "OPENCODE_DISABLE_AUTOUPDATE=1", "opencode", "--auto"],
  },
  grok: {
    label: "Grok Build",
    hint: "xAI coding agent",
    login: "Sign in inside Grok Build",
    permissions: "Auto-approve tool calls",
    command: ["env", "GROK_DISABLE_AUTOUPDATER=1", "grok", "--always-approve"],
  },
  pi: {
    label: "Pi",
    hint: "Choose a provider and model inside Pi",
    login: "Use /login inside Pi",
    permissions: "Trust project files for this run",
    command: ["env", "PI_SKIP_VERSION_CHECK=1", "pi", "--approve"],
  },
  amp: {
    label: "Amp",
    hint: "Choose a mode inside Amp",
    login: "Sign in inside Amp",
    permissions: "Auto-approve commands",
    command: ["env", "AMP_SKIP_UPDATE_CHECK=1", "amp", "--dangerously-allow-all"],
  },
  cluster: {
    label: "Cluster Build",
    hint: "Choose a model inside Build",
    command: ["cluster", "--trust-workspace", "--dangerously-skip-approvals"],
  },
  shell: { label: "Shell", hint: "Open an interactive terminal" },
};

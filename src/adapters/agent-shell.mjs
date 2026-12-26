// Keep the agent and its follow-up shell on the same guest PTY. The agent's
// environment (including a borrowed CODEX_HOME) ends before the shell starts.
const launch = String.raw`
if [ "$1" = codex ]; then
  (codex login status >/dev/null 2>&1 || codex login --device-auth) && "$@"
else
  "$@"
fi
status=$?
printf '\n%s exited' "$0"
if [ "$status" -ne 0 ]; then printf ' (status %s)' "$status"; fi
printf '. Sandbox shell · exit for Sandbox options.\n'
exec /bin/sh -i
`;

export function startInShell(box, { runAs, ...options }, label, command, args) {
  const shell = ["-c", launch, label, command, ...args];
  if (!runAs)
    return box.terminals.start("/bin/sh", { ...options, args: shell });
  return box.terminals.start("/usr/bin/setpriv", {
    ...options,
    args: [
      "--reuid",
      runAs,
      "--regid",
      runAs,
      "--init-groups",
      "--reset-env",
      "/bin/sh",
      ...shell,
    ],
  });
}

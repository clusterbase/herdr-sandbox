// Keep the agent and its follow-up shell on the same guest PTY. The agent's
// process environment ends before the shell starts.
const launch = String.raw`
if [ "$1" = codex ]; then
  (codex login status >/dev/null 2>&1 || codex login --device-auth) && "$@"
elif [ "$1" = cluster ]; then
  (test -s "$HOME/.cluster/auth.json" || cluster login --device) && "$@"
elif [ "$1" = opencode ]; then
  OPENCODE_DISABLE_AUTOUPDATE=1 "$@"
else
  "$@"
fi
status=$?
printf '\n%s exited' "$0"
if [ "$status" -ne 0 ]; then printf ' (status %s)' "$status"; fi
printf '. Sandbox shell · exit for Sandbox options.\n'
exec /bin/sh -i
`;

export function startInShell(
  box,
  { runAs, trust, ...options },
  label,
  command,
  args,
) {
  const prepare = trust
    ? `if [ -x /usr/bin/python3 ]; then
/usr/bin/python3 -I - <<'PY' || exit 1
${trust}
PY
fi
`
    : "";
  const shell = ["-c", prepare + launch, label, command, ...args];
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

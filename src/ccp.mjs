import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { ChoiceError } from "./session.mjs";

const execute = promisify(execFile);
// The Sandbox SDK and lifecycle endpoints both target production.
const productionEnv = () => ({ ...process.env, CCP_CONTEXT: "production" });

async function readCcp(args, signal) {
  try {
    const { stdout } = await execute("ccp", args, {
      signal,
      env: productionEnv(),
      timeout: 30_000,
      maxBuffer: 64 * 1024,
    });
    return stdout.trim();
  } catch (error) {
    signal?.throwIfAborted();
    // Never propagate child process output. It can contain credentials.
    if (error.code === "ENOENT")
      throw new ChoiceError("Install CCP and make sure ccp is on your PATH.");
    if (error.killed)
      throw new ChoiceError("CCP timed out. Check your connection and retry.");
    return "";
  }
}

export async function accessToken(signal) {
  const token = await readCcp(["auth", "print-access-token"], signal);
  if (!token || /[^\x21-\x7e]/.test(token))
    throw new ChoiceError("Sign in with ccp auth login and reopen this pane.");
  return token;
}

async function currentOrg() {
  const output = await readCcp(["org", "current", "--json"]);
  if (!output) return;
  try {
    const org = JSON.parse(output);
    if (typeof org.organization_id === "string" && org.organization_id.trim())
      return org.organization_id;
  } catch {
    // Only display a fixed diagnostic for unexpected CLI output.
  }
  throw new ChoiceError(
    "Unexpected response from ccp org current. Update CCP.",
  );
}

export async function resolveOrg(confirm) {
  let id = await currentOrg();
  if (id) return id;

  // CCP may need a login before it can determine the default organization.
  if (!(await readCcp(["auth", "print-access-token"]))) {
    await setup(["auth", "login"], "Sign in to Clusterbase", confirm);
    id = await currentOrg();
    if (id) return id;
  }
  await setup(
    ["org", "use"],
    "Choose and save a default organization",
    confirm,
  );
  id = await currentOrg();
  if (!id) throw new ChoiceError("Could not resolve your CCP organization.");
  return id;
}

async function setup(args, label, confirm) {
  const command = "ccp " + args.join(" ");
  if (!(await confirm(`${label} with ${command}? [Y/n] `)))
    throw new ChoiceError("Setup cancelled.");
  try {
    execFileSync("ccp", args, {
      env: productionEnv(),
      stdio: "inherit",
      timeout: 300_000,
    });
  } catch {
    throw new ChoiceError(`Could not finish ${command}. Retry in a terminal.`);
  }
}

export function validateSandboxId(id) {
  if (!/^sbx_[a-zA-Z0-9_-]+$/.test(id))
    throw new ChoiceError("Invalid Sandbox ID.");
}

export async function sandboxState(id, pause = false, signal) {
  validateSandboxId(id);
  const response = await fetch(
    "https://api.clusterbase.dev/api/v1/sandboxes/" +
      id +
      (pause ? "/pause" : ""),
    {
      method: pause ? "POST" : "GET",
      redirect: "error",
      headers: { Authorization: "Bearer " + (await accessToken(signal)) },
      signal: signal ?? AbortSignal.timeout(pause ? 120000 : 10000),
    },
  );
  if (pause) {
    if (response.status !== 204)
      throw new ChoiceError(
        "Pause was not confirmed. Check Resume session before retrying.",
      );
    return "paused";
  }
  if (!response.ok) return "unknown";
  const record = await response.json();
  // An active Sandbox can have a paused or offline VM.
  const state = record.status === "running" ? record.vm_status : record.status;
  return state ?? "unknown";
}

import { execFileSync } from "node:child_process";
import { validateAction } from "./session.mjs";

const action = process.env.HERDR_PLUGIN_ACTION_ID;
validateAction(action);
execFileSync(
  process.env.HERDR_BIN_PATH ?? "herdr",
  [
    "plugin",
    "pane",
    "open",
    "--plugin",
    "clusterbase.sandbox",
    "--entrypoint",
    "terminal",
    "--direction",
    "right",
    "--focus",
    "--env",
    `CLUSTERBASE_TERMINAL_ACTION=${action}`,
  ],
  { stdio: "inherit", timeout: 10_000 },
);

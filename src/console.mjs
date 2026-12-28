import { spawnSync } from "node:child_process";

export function openConsole(url) {
  return (
    spawnSync(process.platform === "darwin" ? "open" : "xdg-open", [url], {
      stdio: "ignore",
      timeout: 5000,
    }).status === 0
  );
}

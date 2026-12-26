import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, basename } from "node:path";
import { randomUUID } from "node:crypto";

export function workspaceLabel(context) {
  const { workspace_cwd, focused_pane_cwd } = JSON.parse(context || "{}");
  return (
    basename(workspace_cwd || focused_pane_cwd || "").replace(
      /[\p{Cc}\p{Cf}]/gu,
      "",
    ) || "Herdr"
  );
}

// One file per launch so simultaneous panes never overwrite each other's entries.
export async function history(root, org, workspace) {
  const dir = join(root, Buffer.from(org).toString("base64url"));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  return {
    async begin(action) {
      const key = randomUUID();
      const record = { action, workspace, created: Date.now() };
      const temp = join(dir, key + ".tmp");
      await writeFile(temp, JSON.stringify(record), { mode: 0o600 });
      await rename(temp, join(dir, key));
      return key;
    },
    async entries() {
      const result = [];
      for (const key of await readdir(dir)) {
        if (!/^[a-f0-9-]{36}$/.test(key)) continue;
        try {
          const record = JSON.parse(await readFile(join(dir, key), "utf8"));
          result.push({ ...record, key });
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
      return result.sort((a, b) => b.created - a.created);
    },
    forget(key) {
      return rm(join(dir, key), { force: true });
    },
  };
}

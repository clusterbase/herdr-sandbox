import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, basename } from "node:path";
import { createHash, randomUUID } from "node:crypto";

export function workspaceLabel(context) {
  const { workspace_cwd, focused_pane_cwd } = JSON.parse(context || "{}");
  return (
    basename(focused_pane_cwd || workspace_cwd || "").replace(
      /[\p{Cc}\p{Cf}]/gu,
      "",
    ) || "Herdr"
  );
}

// One file per launch so simultaneous panes never overwrite each other's entries.
export async function history(root, org, workspace) {
  const dir = join(root, Buffer.from(org).toString("base64url"));
  await mkdir(dir, { recursive: true, mode: 0o700 });
  async function write(key, record) {
    const temp = join(dir, randomUUID() + ".tmp");
    await writeFile(temp, JSON.stringify(record), { mode: 0o600 });
    await rename(temp, join(dir, key));
  }
  return {
    workspace,
    async preferences(root) {
      const path =
        "prefs-" +
        createHash("sha256")
          .update(root || workspace)
          .digest("hex");
      let values = {};
      try {
        values = JSON.parse(await readFile(join(dir, path), "utf8"));
      } catch (err) {
        if (err.code !== "ENOENT") throw err;
      }
      return {
        values,
        save: async (action, settings) =>
          write(path, { ...values, last: action, [action]: settings }),
      };
    },
    async begin(action, settings, root) {
      const key = randomUUID();
      await write(key, {
        action,
        workspace,
        settings,
        root,
        created: Date.now(),
      });
      return key;
    },
    async saveSource(key, source) {
      const record = JSON.parse(await readFile(join(dir, key), "utf8"));
      await write(key, { ...record, source });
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

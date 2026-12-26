import { snapshot, SyncError } from "./worktree.mjs";

export const labels = {
  open: "Open Sandbox",
  codex: "Codex",
  claude: "Claude Code",
  shell: "Shell",
  sessions: "Resume session",
};
export async function configure(action, choose, template, ui) {
  const settings = {};
  let files;
  const label = labels[action];
  for (;;) {
    const options = [
      {
        value: "new",
        label:
          "Start " +
          label +
          (action === "codex" && !template ? " · device sign-in" : ""),
      },
    ];
    if (action === "codex" && !template)
      options.push({
        value: "share",
        label: "Start with local Codex login",
        hint: "Guest programs can use your login until it expires",
      });
    if (ui.root)
      options.push({
        value: "files",
        label: files
          ? "Remove worktree copy"
          : "Copy tracked files from " + ui.root,
        hint: files ? "Start empty" : "Enables Pull changes",
      });
    if (action !== "shell") {
      options.push(
        { value: "model", label: "Model · " + (settings.model || "default") },
        {
          value: "effort",
          label: "Effort · " + (settings.effort || "default"),
        },
      );
    }
    options.push({ value: "cancel", label: "Cancel" });
    const choice = await choose(
      `New ${template || "Sandbox"} · ${template ? "expires in 24h" : "no expiry"}\n${files ? files.paths.length + " tracked files from " + files.source.root : "Empty workspace"}\nRuntime billed per second · paused storage billed separately`,
      options,
    );
    if (
      choice === "new" ||
      (choice === "share" && action === "codex" && !template)
    )
      return { share: choice === "share", settings, files };
    if (choice === "model") {
      const model = await ui.model(settings.model);
      if (model !== undefined) settings.model = model;
    } else if (choice === "effort") {
      const effort = await choose(
        "Reasoning effort",
        ["default", "low", "medium", "high"].map((value) => ({
          value,
          label: value,
        })),
      );
      if (effort) settings.effort = effort === "default" ? undefined : effort;
    } else if (choice === "files" && ui.root) {
      if (files) {
        files = undefined;
        continue;
      }
      console.log("Preparing snapshot…");
      try {
        const candidate = snapshot(ui.root);
        for (;;) {
          const answer = await choose(
            `Include ${candidate.paths.length} tracked files from ${ui.root}?\nIncludes local edits. Check for secrets before sharing.`,
            [
              { value: "include", label: "Include snapshot on launch" },
              { value: "list", label: "Show file list" },
              { value: "cancel", label: "Keep workspace empty" },
            ],
          );
          if (answer === "list") {
            console.log(candidate.paths.join("\n"));
            continue;
          }
          if (answer === "include") files = candidate;
          break;
        }
      } catch (error) {
        if (!(error instanceof SyncError)) throw error;
        console.log(error.message);
      }
    } else return;
  }
}

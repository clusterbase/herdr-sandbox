import { openConsole } from "./console.mjs";
import { readFileSync } from "node:fs";
import grpc from "@grpc/grpc-js";
import loader from "@grpc/proto-loader";
import { accessToken } from "./ccp.mjs";
import { SyncError } from "./worktree.mjs";

// Load only the two recipe methods used by the launcher.
const definition = loader.fromJSON(
  JSON.parse(readFileSync(new URL("./recipes.json", import.meta.url), "utf8")),
);
export const Recipes =
  grpc.loadPackageDefinition(definition).cluster.managedagents.v1
    .EnvironmentRecipesService;

function connect() {
  return new Recipes(
    "agents.clusterbase.dev:443",
    grpc.credentials.createSsl(),
  );
}
export function buildEnvironments(organizationId, clientFactory = connect) {
  async function request(method, input) {
    const headers = new grpc.Metadata();
    headers.set("authorization", "Bearer " + (await accessToken()));
    const client = clientFactory();
    try {
      return await new Promise((resolve, reject) =>
        client[method](
          { organizationId, ...input },
          headers,
          { deadline: Date.now() + 15000 },
          (error, response) =>
            error
              ? reject(
                  new SyncError(
                    method === "listEnvironments"
                      ? "Could not load Build environments. Check your CCP login and organization."
                      : "Environment changed or unavailable. Select it again.",
                  ),
                )
              : resolve(response),
        ),
      );
    } finally {
      client.close();
    }
  }
  return {
    consoleUrl:
      "https://console.clusterbase.ai/console/" +
      encodeURIComponent(organizationId) +
      "/environments",
    async list() {
      const result = await request("listEnvironments", {});
      return (result.environments ?? []).filter(
        (e) => e.organizationId === organizationId && !e.archived,
      );
    },
    async confirm(recipe) {
      const { environment, confirmation } = await request(
        "confirmEnvironment",
        { environmentId: recipe.id, expectedVersion: recipe.version },
      );
      if (
        !confirmation ||
        environment?.id !== recipe.id ||
        environment.organizationId !== organizationId ||
        environment.version !== recipe.version ||
        environment.archived ||
        environment.buildId !== recipe.buildId
      )
        throw new SyncError("Environment changed. Select it again.");
    },
  };
}

function unavailable(recipe) {
  if (recipe.publishedRevisionId || recipe.kind === 2)
    return "Published revision · open in Build";
  if (
    recipe.kind !== 1 ||
    !recipe.version ||
    !recipe.id ||
    !["desktop", "development", "coding-agents"].includes(recipe.config?.base)
  )
    return "Unsupported image";
  if (recipe.requiresBuild && !recipe.buildId)
    return "Build this image in Build first";
  const path = recipe.config.startupDirectory || "/workspace";
  if (
    !/^\/workspace(?:\/|$)/.test(path) ||
    path.split("/").includes("..") ||
    /[\p{Cc}]/u.test(path)
  )
    return "Invalid startup directory";
}

export async function consolePrompt(
  choose,
  url,
  opened,
  output = process.stdout,
) {
  let showUrl = false;
  let sent = false;
  for (;;) {
    const action = await choose(
      opened
        ? "Refresh after saving in Clusterbase Console"
        : "Manage environments",
      [
        { value: "copy", label: "Copy link" },
        { value: "refresh", label: "Refresh environments" },
        { value: "url", label: showUrl ? "Hide URL" : "Show full URL" },
      ],
      {
        initial: opened || sent ? "refresh" : "copy",
        consoleLink: opened ? undefined : url,
        details: showUrl ? [url] : sent ? ["Paste in your local browser."] : [],
        requireFullDetails: showUrl,
      },
    );
    if (action === "copy") {
      // Herdr forwards OSC 52 through SSH. Only write on an explicit selection.
      output.write(`\x1b]52;c;${Buffer.from(url).toString("base64")}\x07`);
      sent = true;
    } else if (action === "url") {
      showUrl = !showUrl;
    } else {
      return action;
    }
  }
}

export async function pickEnvironment(ui, choose, current) {
  let rows, loadError;
  for (;;) {
    if (!rows) {
      ui.progress?.("Loading environments…");
      loadError = undefined;
      try {
        rows = await ui.environments.list();
      } catch (error) {
        rows = [];
        loadError =
          error instanceof SyncError
            ? error.message
            : "Could not load saved environments.";
      }
    }
    const selected = rows.findIndex((r) => r.id === current?.recipe?.id);
    const key = await choose(
      "Environment",
      [
        {
          value: "default",
          label: "Default",
          hint: "Terminal only",
          section: rows.length ? "Built-in" : undefined,
        },
        {
          value: "desktop",
          label: "Desktop + Blink",
          hint: "Full GUI with browser",
        },
        ...rows.map((r, i) => ({
          value: String(i),
          section: i === 0 ? "Saved" : undefined,
          label: r.name,
          hint:
            unavailable(r) ??
            [
              r.config.base,
              r.buildId ? "custom image" : "",
              r.config.startupScript ? "startup script" : "",
            ]
              .filter(Boolean)
              .join(" · "),
        })),
        ...(loadError
          ? [{ value: "retry", label: "Retry loading environments" }]
          : []),
        {
          value: "manage",
          label: "Manage environments ↗",
          hint: "Open Clusterbase Console",
        },
      ],
      {
        initial:
          selected >= 0
            ? String(selected)
            : current && !current.recipe
              ? "desktop"
              : "default",
        details: loadError ? [loadError] : [],
      },
    );
    if (key === "default") return;
    if (key === "desktop")
      return {
        name: "Desktop + Blink",
        desktop: true,
        template: { system: "desktop" },
      };
    if (key === "retry") {
      rows = undefined;
      continue;
    }
    if (!key) return current;
    if (key === "manage") {
      const url = ui.environments.consoleUrl;
      if (ui.preview) {
        await choose("Console unavailable in offline preview", [
          { value: "back", label: "Back" },
        ]);
        continue;
      }
      const opened = openConsole(url);
      const next = await consolePrompt(choose, url, opened);
      if (next === "refresh") rows = undefined;
      continue;
    }
    const recipe = rows[Number(key)];
    const reason = unavailable(recipe);
    if (reason) {
      await choose(reason, [{ value: "back", label: "Back" }]);
      continue;
    }
    const { base, startupScript, startupDirectory } = recipe.config;
    for (;;) {
      const answer = await choose(
        recipe.name,
        [
          ...(startupScript
            ? [{ value: "review", label: "Review startup script" }]
            : []),
          { value: "use", label: "Use environment" },
          { value: "back", label: "Back" },
        ],
        {
          initial: startupScript ? "review" : "use",
          details: [
            base + (recipe.buildId ? " · custom image · expires in 24h" : ""),
            "Use Herdr workspace selection. Skip saved repositories.",
            "Guest sign-in only. No local login or GitHub grant.",
            ...(startupScript
              ? [
                  "Run startup once in " +
                    (startupDirectory || "/workspace") +
                    " after workspace setup.",
                ]
              : []),
          ],
        },
      );
      if (answer === "review") {
        await ui.review("Startup script", startupScript.split("\n"));
        continue;
      }
      if (answer !== "use") break;
      return {
        name: recipe.name,
        recipe,
        desktop: base === "desktop",
        template: recipe.buildId
          ? { name: recipe.id, expectedBuildId: recipe.buildId }
          : { system: base },
      };
    }
  }
}

export async function runStartup(box, config) {
  if (!config?.startupScript) return;
  const result = await box.commands.run(
    "/bin/bash",
    ["-c", config.startupScript],
    {
      workingDir: config.startupDirectory || "/workspace",
      timeoutSeconds: 600,
      timeoutMs: 610000,
    },
  );
  if (result.exitCode !== 0 || result.error || result.timedOut)
    throw new SyncError(
      "Startup script failed. Check the script and workspace directory in Build.",
    );
}

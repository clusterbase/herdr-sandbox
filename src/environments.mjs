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

export async function pickEnvironment(ui, choose, current) {
  const source = await choose(
    "Environment",
    [
      { value: "default", label: "Default", hint: "Terminal only" },
      {
        value: "desktop",
        label: "Desktop + Blink",
        hint: "Open a browser viewer",
      },
      { value: "saved", label: "Saved Build environments" },
      { value: "back", label: "Back" },
    ],
    { initial: current?.recipe ? "saved" : current ? "desktop" : "default" },
  );
  if (source === "default") return;
  if (source === "desktop")
    return {
      name: "Desktop + Blink",
      desktop: true,
      template: { system: "desktop" },
    };
  if (source !== "saved") return current;
  ui.progress?.("Loading Build environments…");
  let rows;
  try {
    rows = await ui.environments.list();
  } catch (error) {
    await choose(
      error instanceof SyncError
        ? error.message
        : "Could not load Build environments.",
      [{ value: "back", label: "Back" }],
    );
    return current;
  }
  for (;;) {
    const key = await choose(
      rows.length
        ? "Saved Build environments"
        : "No saved environments in this organization",
      [
        ...rows.map((r, i) => ({
          value: String(i),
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
        { value: "back", label: "Back" },
      ],
    );
    if (!key || key === "back") return current;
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

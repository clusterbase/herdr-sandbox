// Generate only the read-only methods used by Herdr. The schema source stays private.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import protobuf from "protobufjs";

const output = new URL("../src/recipes.json", import.meta.url);
const source = "proto/cluster/managedagents/v1/environment_recipes.proto";
const pin = "b6720543d9b29c2123875a115416b999670c24dfbb02f3a16cb545fb2ff1ac5b";
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const input = process.argv[2];
if (!input) {
  if (
    digest(readFileSync(output)) !==
    "8d73de52299b23928e55cca093c1209b7526c36379838de3fba7a82bf88b82f6"
  )
    throw Error(
      "Recipe descriptor changed. Regenerate from the pinned source.",
    );
  process.exit(0);
}
const bytes = readFileSync(input + "/" + source);
if (digest(bytes) !== pin)
  throw Error("Expected the pinned environment recipe schema.");
const root = protobuf.parse(bytes.toString("utf8")).root;
const api = root.lookup("cluster.managedagents.v1");
const service = api.lookupService("EnvironmentRecipesService");
for (const method of service.methodsArray) {
  if (!["ListEnvironments", "ConfirmEnvironment"].includes(method.name))
    service.remove(method);
}
const config = api.lookupType("EnvironmentRecipeConfig");
for (const field of config.fieldsArray) {
  if (!["base", "startupScript", "startupDirectory"].includes(field.name)) {
    if (field.partOf) config.remove(field.partOf);
    else config.remove(field);
  }
}
const keep = new Set([service]);
function include(type) {
  if (!type || keep.has(type)) return;
  keep.add(type);
  for (const field of type.fieldsArray ?? [])
    include(field.resolve().resolvedType);
}
for (const method of service.methodsArray) {
  include(api.lookupType(method.requestType));
  include(api.lookupType(method.responseType));
}
for (const type of api.nestedArray) if (!keep.has(type)) api.remove(type);
const json = JSON.stringify(root.toJSON(), null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(output, json);
else if (readFileSync(output, "utf8") !== json)
  throw Error("Stale recipe descriptor");
console.log(fileURLToPath(output), digest(json));

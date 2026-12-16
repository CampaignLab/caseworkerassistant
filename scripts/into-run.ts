// Put a component's description into a copy of a frozen run, in place of the
// hand-made one an asset carries, so the showrunner plays what the component wrote.
// A stop-gap until the run builder (lane D) does this, with events and rendering.
//
//   npm run into-run -- <response.json> <run dir> <asset id> <out dir> [description id]
//
// Then: RUN_DIR=<out dir> npm start in the showrunner.

import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ComponentResponse } from "../src/kit/types.ts";

const [responsePath, runDir, assetId, outDir, descriptionId] = process.argv.slice(2);
if (!outDir) {
  console.error("Missing arguments. usage: npm run into-run -- <response.json> <run dir> <asset id> <out dir> [description id] (casework-assistant/into-run-usage)");
  process.exit(2);
}
const response = JSON.parse(readFileSync(responsePath, "utf8")) as ComponentResponse;
if (response.status === "failed") throw new Error(`${responsePath} is a failed response, so there is nothing to put into the run: ${response.error?.message}. Call the component again first. (casework-assistant/into-run-response-failed)`);
const description = descriptionId ? response.descriptions.find((d) => d.id === descriptionId) : response.descriptions[0];
if (!description) throw new Error(`${responsePath} has no description ${descriptionId ?? "at all"}; it has ${response.descriptions.map((d) => d.id).join(", ") || "none"}. Give one of those ids. (casework-assistant/into-run-no-description)`);

if (resolve(outDir) !== resolve(runDir)) cpSync(runDir, outDir, { recursive: true });
const runPath = join(outDir, "run.json");
const run = JSON.parse(readFileSync(runPath, "utf8"));
const asset = run.assets.find((a: { id: string }) => a.id === assetId);
if (!asset) throw new Error(`${runPath} has no asset ${assetId}. Give the id of one of its assets. (casework-assistant/into-run-no-asset)`);
if (asset.mediaType !== description.mediaType) throw new Error(`Asset ${assetId} is ${asset.mediaType} but the description is ${description.mediaType}, so it can't carry it. Pick an asset of the same media type. (casework-assistant/into-run-media-type-mismatch)`);

const shots = description.body.shots as { durationMs: number }[] | undefined;
const length = shots?.reduce((n, s) => n + s.durationMs, 0);
if (length !== undefined && asset.file.durationMs !== undefined && length !== asset.file.durationMs) {
  console.warn(`Note: the description lasts ${length} ms, the asset ${asset.file.durationMs} ms; the cue sheet is timed for the asset.`);
}
asset.origin = {
  kind: "placeholder",
  standsFor: asset.origin.standsFor ?? asset.title ?? assetId,
  madeBy: { kind: "component", name: response.component.name, implementation: response.component.implementation },
  description: { format: description.format, body: description.body },
};
if (length !== undefined) asset.file.durationMs = length;
asset.depictsRealPeople = description.body.realPeople.some((p) => p.how === "depicts");
run.settings.implementations[response.component.name] = response.component.implementation;
writeFileSync(runPath, JSON.stringify(run, null, 2) + "\n");
console.log(`${assetId} in ${runPath} now carries ${response.component.name}'s ${description.format} (${description.title ?? description.id}).`);

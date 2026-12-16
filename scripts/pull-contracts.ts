// Refresh the pinned contracts from a clone of the hub, on purpose:
//   npm run contracts:pull -- ../campaign-hub
// Copies the hub's contracts/schemas/ here and writes the hub commit to contracts/PINNED.md.

import { cpSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";

const hub = process.argv[2];
if (!hub) {
  console.error("usage: npm run contracts:pull -- <path to a clone of CampaignLab/campaign-hub>");
  process.exit(2);
}
const commit = execFileSync("git", ["-C", hub, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();
rmSync("contracts/schemas", { recursive: true, force: true });
cpSync(join(hub, "contracts", "schemas"), "contracts/schemas", { recursive: true });
writeFileSync(
  "contracts/PINNED.md",
  `# Pinned contracts\n\n\`schemas/\` is a copy of the hub's \`contracts/schemas/\` at commit \`${commit}\` of [CampaignLab/campaign-hub](https://github.com/CampaignLab/campaign-hub/tree/${commit}/contracts), refreshed with \`npm run contracts:pull -- <hub clone>\`. Never edit it here: contracts change only by hub pull request.\n`,
);
console.log(`Pinned the hub's contracts at ${commit}. Run npm test.`);

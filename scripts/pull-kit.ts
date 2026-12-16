// Refresh the kit from the component template, on purpose:
//   npm run kit:pull                                  # CampaignLab/component-template at main
//   npm run kit:pull -- <clone or git URL> [<ref>]    # another source; ref a branch, a tag or a commit
// Replaces src/kit/ (and the kit's own tests and these scripts) with the template's at that commit, and
// writes the commit to KIT_PINNED.md. A component never edits src/kit/ itself: what it needs goes to the
// template first, then every component pulls it, so the copies stop drifting (the module review, 2026-10-24).

import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DEFAULT_SOURCE = "https://github.com/CampaignLab/component-template";
const [source = DEFAULT_SOURCE, ref = "main"] = process.argv.slice(2);

/** The files the kit is: the kit itself, its own tests, and the scripts every component shares. */
const KIT_PATHS = ["src/kit", "test/kit.test.ts", "test/kit-helpers.test.ts", "test/claude.test.ts", "test/contract.test.ts", "scripts/pull-kit.ts", "scripts/pull-contracts.ts"];

const git = (args: string[], cwd?: string) => execFileSync("git", args, { encoding: "utf8", cwd }).trim();

let from = source;
let scratch: string | undefined;
if (!existsSync(source)) {
  scratch = mkdtempSync(join(tmpdir(), "kit-pull-"));
  git(["clone", "--quiet", "--depth", "50", source, scratch]);
  if (ref !== "main") {
    // A commit in the clone's history (a short id will do), else a branch, a tag or a full commit id to fetch.
    try {
      git(["-C", scratch, "checkout", "--quiet", git(["-C", scratch, "rev-parse", "--verify", "--quiet", `${ref}^{commit}`])]);
    } catch {
      git(["-C", scratch, "fetch", "--quiet", "--depth", "50", "origin", ref]);
      git(["-C", scratch, "checkout", "--quiet", "FETCH_HEAD"]);
    }
  }
  from = scratch;
} else if (ref !== "main") {
  throw new Error(`Can't pull ref ${ref} from the local clone ${source}: a ref works only with a git URL. Check out that commit in the clone and run kit:pull without a ref. (component-kit/pull-kit-ref-with-clone)`);
}
try {
  const commit = git(["-C", from, "rev-parse", "--short", "HEAD"]);
  for (const path of KIT_PATHS) {
    if (!existsSync(join(from, path))) continue;
    rmSync(path, { recursive: true, force: true });
    cpSync(join(from, path), path, { recursive: true });
  }
  // The script itself is how a component gets kit:pull the first time.
  const pkg = JSON.parse(readFileSync("package.json", "utf8"));
  if (pkg.scripts?.["kit:pull"] !== "tsx scripts/pull-kit.ts") {
    pkg.scripts = { ...pkg.scripts, "kit:pull": "tsx scripts/pull-kit.ts" };
    writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
  }
  const kitFiles = readdirSync("src/kit").sort().join(", ");
  writeFileSync(
    "KIT_PINNED.md",
    `# Pinned kit\n\n\`src/kit/\` (${kitFiles}), \`test/kit.test.ts\`, \`test/kit-helpers.test.ts\`, \`test/claude.test.ts\`, \`test/contract.test.ts\` and \`scripts/pull-kit.ts\` and \`scripts/pull-contracts.ts\` are copies of [CampaignLab/component-template](https://github.com/CampaignLab/component-template/tree/${commit}) at commit \`${commit}\`, refreshed with \`npm run kit:pull\`. Never edit them here: change the template, then pull.\n`,
  );
  console.log(`Pulled the kit at ${commit}. Run npm run check and npm test.`);
} finally {
  if (scratch) rmSync(scratch, { recursive: true, force: true });
}

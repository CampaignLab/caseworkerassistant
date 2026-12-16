// The local runner: answer one component request from a file, without a server.
//   npm run call -- fixtures/request.json            print the response
//   npm run call -- fixtures/request.json out.json   and write it to a file
// Exits 1 if the response is not ok.

import { readFileSync, writeFileSync } from "node:fs";
import { component } from "../src/component.ts";
import { makeHandler } from "../src/kit/component.ts";

const [path, out] = process.argv.slice(2);
if (!path) {
  console.error("Give the request file to answer. usage: npm run call -- <request.json> [response.json] (casework-assistant/call-usage)");
  process.exit(2);
}
const answer = await makeHandler(component)(JSON.parse(readFileSync(path, "utf8")));
const text = JSON.stringify(answer.body, null, 2) + "\n";
if (out) writeFileSync(out, text);
console.log(text);
const status = "status" in answer.body ? answer.body.status : "rejected";
console.error(`HTTP ${answer.httpStatus}, ${status}`);
process.exit(status === "ok" ? 0 : 1);

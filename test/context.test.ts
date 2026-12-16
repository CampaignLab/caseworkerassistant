// Context (contracts 0.5.0): the earlier outputs a request carries reach the model's prompt,
// and the component says on the second screen what it read.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Ask } from "../src/claude.ts";
import { caseworkAssistant } from "../src/component.ts";
import { ComponentError, makeHandler } from "../src/kit/component.ts";
import type { ComponentRequest, ComponentResponse } from "../src/kit/types.ts";

const request: ComponentRequest = JSON.parse(readFileSync(new URL("./context-request.json", import.meta.url), "utf8"));
const reads: string[] = JSON.parse(readFileSync(new URL("../component.json", import.meta.url), "utf8")).context.formats;

async function promptFor(req: ComponentRequest): Promise<{ prompt: string; res: ComponentResponse }> {
  let prompt = "";
  const spy: Ask = async (call) => {
    prompt = call.prompt;
    throw new ComponentError("x-test-stop", "stopped after the prompt", false);
  };
  const res = (await makeHandler(caseworkAssistant(spy))(req)).body as ComponentResponse;
  return { prompt, res };
}

test("the context items in the formats it reads go into the prompt; others do not", async () => {
  const { prompt, res } = await promptFor(request);
  assert.match(prompt, /The story so far/);
  const read = request.context!.filter((i) => reads.includes(i.description.format));
  const ignored = request.context!.filter((i) => !reads.includes(i.description.format));
  assert.ok(read.length > 0 && ignored.length > 0);
  for (const item of read) assert.ok(prompt.includes(item.title!), `${item.title} is missing from the prompt`);
  for (const item of ignored) assert.ok(!prompt.includes(item.title!), `${item.title} should not be in the prompt`);
  assert.ok(res.events.some((e) => e.kind === "thought" && JSON.stringify(e.refs?.assets) === JSON.stringify(read.map((i) => i.id))), "a thought event names what it read");
});

test("with no context the prompt has no story so far", async () => {
  const { prompt } = await promptFor({ ...request, context: undefined });
  assert.match(prompt, /Casework for: /);
  assert.doesNotMatch(prompt, /The story so far/);
});

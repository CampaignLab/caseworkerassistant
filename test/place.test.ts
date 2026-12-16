// A run set outside the Vale gets nothing of the Vale's (2026-11-23: a Congleton Test run got
// a canvass brief for "Harbour View, Barry"): the offline outputs and what the model is asked name no
// Vale town, street or story, while a Vale run, or a request with no place, stays as it was.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Ask } from "../src/claude.ts";
import { caseworkAssistant } from "../src/component.ts";
import { makeHandler } from "../src/kit/component.ts";
import type { ComponentRequest, ComponentResponse } from "../src/kit/types.ts";
import { placeOf, nameOfSlug, VALE_WORDS } from "../src/place.ts";

const load = (path: string): ComponentRequest => JSON.parse(readFileSync(new URL(`../fixtures/${path}`, import.meta.url), "utf8"));

/** The offline fixture moved to Congleton: its place dossier, and inputs with no Vale words of their own. */
function elsewhere(implementation = "offline"): ComponentRequest {
  const req = load("casework-offline.json");
  req.component.implementation = implementation;
  req.dossiers = [{ id: "place-congleton-constituency", version: "placeholder" }];
  req.facts = [];
  const inputs = req.inputs as Record<string, unknown>;
  if (inputs.realPeople) inputs.realPeople = [{ name: "Sarah Russell", publicRole: "MP for Congleton" }];
  inputs.candidate = { name: "Gwen Prothero", area: "Sandbach" };
  inputs.story = "A hotel in the town is to house asylum seekers; online, people are angry and repeating rumours the council has not confirmed.";
  inputs.cases = (inputs.cases as { where: string; problem: string }[]).map((c) => ({ ...c, where: "Sandbach", problem: c.problem.replace(/Cowbridge|Barry/g, "town") }));
  const left = JSON.stringify(req.inputs).match(VALE_WORDS);
  assert.equal(left, null, `the test's own inputs still name ${left?.[0]}`);
  return req;
}

const silent: Ask = async () => ({ json: { items: {} }, cost: { provider: "anthropic", model: "claude-opus-4-8", inputTokens: 0, outputTokens: 0, amount: 0 } });

test("the place comes from the run's constituency dossier; the Vale, or none, stays the Vale", () => {
  assert.deepEqual(placeOf([{ id: "place-congleton-constituency" }]), { vale: false, area: "Congleton" });
  assert.deepEqual(placeOf([{ id: "place-vale-of-glamorgan-constituency" }]), { vale: true, area: "Vale of Glamorgan" });
  assert.deepEqual(placeOf([]), { vale: true, area: "Vale of Glamorgan" });
  assert.equal(nameOfSlug("stoke-on-trent-central"), "Stoke-on-Trent Central");
  assert.equal(nameOfSlug("great-grimsby-and-cleethorpes"), "Great Grimsby and Cleethorpes");
});

test("offline, a run set in Congleton gets no Vale town, street or story", async () => {
  const res = (await makeHandler(caseworkAssistant())(elsewhere())).body as ComponentResponse;
  assert.equal(res.status, "ok", res.error?.message);
  const out = JSON.stringify(res);
  assert.equal(out.match(VALE_WORDS), null, `the response names ${out.match(VALE_WORDS)?.[0]}`);
});

test("live, the model is asked nothing of the Vale for a run set in Congleton", async () => {
  const asked: string[] = [];
  const ask: Ask = async (call) => {
    asked.push(`${call.system}\n${call.prompt}`);
    return silent(call);
  };
  await makeHandler(caseworkAssistant(ask))(elsewhere("minimum-viable"));
  assert.ok(asked.length > 0);
  for (const a of asked) assert.equal(a.match(VALE_WORDS), null, `the model is asked about ${a.match(VALE_WORDS)?.[0]}`);
});

test("outside the Vale, a case or a candidate given a Vale town is moved to the run's area", async () => {
  const req = elsewhere();
  const inputs = req.inputs as { candidate: { area: string }; cases: { where: string }[] };
  inputs.candidate.area = "Llantwit Major";
  inputs.cases[0].where = "Barry";
  const res = (await makeHandler(caseworkAssistant())(req)).body as ComponentResponse;
  assert.equal(res.descriptions[0].title, "Casework: Council housing, Congleton");
  assert.equal(JSON.stringify(res).match(VALE_WORDS), null);
});

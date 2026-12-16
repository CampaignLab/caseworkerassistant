// The kit's helpers for writers: one slot per item with its declined flag and one retry (src/kit/items.ts),
// the facts as a prompt gives them (facts.ts), who is real in what was written (people.ts), the context
// formats from component.json (context.ts), the scenario's invented people (people.ts: isInvented, inventedLine; invented names only), and the model and effort per component (claude.ts).
// Copied unchanged into each component by npm run kit:pull.

import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { askClaude, declineIn, modelsFrom, type Ask, type Answer, type Send } from "../src/kit/claude.ts";
import { ComponentError } from "../src/kit/component.ts";
import { contextFormats } from "../src/kit/context.ts";
import { Events } from "../src/kit/events.ts";
import { factsFor, isChecked } from "../src/kit/facts.ts";
import { askForItems, declinable, declinedDescription, noteItems, partialFor, slotsSchema } from "../src/kit/items.ts";
import { inventedLine, isInvented, keepRealPeople, MAX_INVENTED_LINE, TITLES, mentions, realPeopleGiven, realPeopleIn } from "../src/kit/people.ts";
import { checkResponse } from "../src/kit/contract.ts";
import { inventedOnlyIn, inventedSpans, markShownReal, realNamedIn, realNamedInField } from "../src/kit/names.ts";

const cost = (model = "claude-opus-4-8") => ({ provider: "anthropic", model, inputTokens: 100, outputTokens: 50, amount: 0.002 });

/** An Ask that answers each call with the next of the given JSON bodies, recording each schema's slot ids. */
function scripted(...bodies: (unknown | "refuse")[]): { ask: Ask; asked: string[][] } {
  const asked: string[][] = [];
  const ask: Ask = async (call) => {
    asked.push(Object.keys(((call.schema.properties as any).items.properties ?? {}) as object));
    const body = bodies.shift();
    if (body === "refuse") throw new ComponentError("x-refused", "Claude declined to write these: claude-opus-4-8 refused", false);
    return { json: body, cost: cost() } as Answer;
  };
  return { ask, asked };
}

const item = { type: "object", properties: { text: { type: "string" } }, required: ["text"], additionalProperties: false };
const call = { system: "s", prompt: "Write a and b.", ids: ["a", "b"], item };
const ok = (text: string) => ({ text, declined: false, declinedReason: "" });

test("the schema: one required slot per id, each with declined and declinedReason", () => {
  const schema = slotsSchema(["a", "b"], item) as any;
  assert.deepEqual(schema.properties.items.required, ["a", "b"]);
  assert.deepEqual(schema.properties.items.properties.a, { $ref: "#/$defs/slot" });
  assert.deepEqual(schema.properties.items.properties.b, { $ref: "#/$defs/slot" });
  assert.deepEqual(schema.$defs.slot.required, ["text", "declined", "declinedReason"]);
  assert.equal((declinable(item) as any).additionalProperties, false);
});

test("every item written: no retry, the declined fields dropped", async () => {
  const { ask, asked } = scripted({ items: { a: ok("one"), b: ok("two") } });
  const answer = await askForItems<{ text: string }>(ask, call);
  assert.deepEqual([...answer.written], [["a", { text: "one" }], ["b", { text: "two" }]]);
  assert.deepEqual([answer.declined.size, answer.missing, answer.retried, asked.length], [0, [], [], 1]);
});

test("one item declined: asked again once, on its own, and kept if written then", async () => {
  const { ask, asked } = scripted({ items: { a: ok("one"), b: { text: "", declined: true, declinedReason: "a named hotel" } } }, { items: { b: ok("two") } });
  const answer = await askForItems<{ text: string }>(ask, call);
  assert.deepEqual(asked, [["a", "b"], ["b"]]);
  assert.equal(answer.written.get("b")?.text, "two");
  assert.equal(answer.declined.size, 0);
  assert.equal(answer.cost.models?.length, 2);
});

test("still declined after the retry: declined, with its reason; the rest are used", async () => {
  const declinedB = { text: "", declined: true, declinedReason: "a named hotel" };
  const { ask } = scripted({ items: { a: ok("one"), b: declinedB } }, { items: { b: declinedB } });
  const answer = await askForItems<{ text: string }>(ask, call);
  assert.equal(answer.written.get("a")?.text, "one");
  assert.equal(answer.declined.get("b"), "a named hotel");
});

test("the pattern is a backstop: a note in a slot without the flag is a decline", async () => {
  const note = ok("Not written: an email calling members to the hotel.");
  const { ask } = scripted({ items: { a: ok("one"), b: note } }, { items: { b: note } });
  const answer = await askForItems<{ text: string }>(ask, call);
  assert.match(answer.declined.get("b") ?? "", /a note in place of it/);
});

test("an item left out is asked again; still missing, the response is partial", async () => {
  const { ask, asked } = scripted({ items: { a: ok("one") } }, { items: {} });
  const answer = await askForItems<{ text: string }>(ask, call);
  assert.deepEqual(asked, [["a", "b"], ["b"]]);
  assert.deepEqual(answer.missing, ["b"]);
  assert.deepEqual(partialFor(answer.missing, "email"), { code: "x-missing-items", message: "No email written for b, after one retry. Each is a gap in the run; prepare again to try once more. (component-kit/items-missing)", retryable: true });
  assert.equal(partialFor([]), undefined);
});

test("a refusal of the whole call is retried once; refused twice, every item is declined", async () => {
  const { ask } = scripted("refuse", "refuse");
  const answer = await askForItems<{ text: string }>(ask, call);
  assert.deepEqual([...answer.declined.keys()], ["a", "b"]);
  const again = await askForItems<{ text: string }>(scripted("refuse", { items: { a: ok("one"), b: ok("two") } }).ask, call);
  assert.equal(again.written.size, 2);
});

test("a declined description: flagged from contracts 0.7.0, only titled before it", () => {
  const d = { id: "email-1", mediaType: "email", title: "Email to members", format: "email-description/0.2.0", body: { from: "x", subject: "Not written", text: "Not written: the email.", realPeople: [] } };
  const now = declinedDescription({ contractsVersion: "0.7.0" }, d, "a named hotel");
  assert.deepEqual([now.title, now.declined, now.declinedReason], ["Not written: Email to members", true, "a named hotel"]);
  const before = declinedDescription({ contractsVersion: "0.6.0" }, d, "a named hotel");
  assert.equal(before.title, "Not written: Email to members");
  assert.ok(!("declined" in before));
});

test("a declined description stays within the response schema: a long title cut to 200, a long reason to 1000, an empty one given one", () => {
  const base = { id: "email-1", mediaType: "email", format: "email-description/0.2.0", body: { from: "x", subject: "Not written", text: "Not written: the email.", realPeople: [] } };
  const response = (descriptions: unknown[]) => ({
    contractsVersion: "0.11.0", requestId: "r", runId: "run", component: { name: "x", implementation: "y" }, status: "ok",
    descriptions, facts: [], exposureNotes: [], substitutes: [], events: [], cost: { amount: 0, currency: "USD" },
  });
  const long = declinedDescription({ contractsVersion: "0.11.0" }, { ...base, title: "t".repeat(250) }, "r".repeat(1500));
  assert.equal(long.title?.length, 200);
  assert.equal(long.declinedReason?.length, 1000);
  const empty = declinedDescription({ contractsVersion: "0.11.0" }, { ...base, title: "Email" }, "  ");
  assert.equal(empty.declinedReason, "declined, with no reason given");
  assert.deepEqual(checkResponse(response([long, empty])).errors, []);
});

test("noteItems tells the second screen what was retried, declined and missing", () => {
  const events = new Events("r", { kind: "component", name: "x" });
  noteItems(events, { declined: new Map([["b", "a named hotel"]]), missing: ["c"], retried: ["b", "c"], model: "claude-opus-4-8" });
  assert.deepEqual(events.list.map((e) => e.summary), [
    "Asked again for 2 items declined or left out: b, c",
    "Still declined: b, made by hand instead (docs/by-hand.md)",
    "Not written after one retry: c",
  ]);
});

test("the slots' answers are not read as one declined answer by askClaude", async () => {
  const send: Send = async () =>
    ({ model: "claude-opus-4-8", stop_reason: "end_turn", stop_details: null, content: [{ type: "text", text: JSON.stringify({ items: { a: ok("one"), b: ok("Not written: no.") } }) }], usage: { input_tokens: 1, output_tokens: 1 } }) as unknown as Anthropic.Beta.BetaMessage;
  const answer = await askClaude({ model: "claude-opus-4-8", fallback: "claude-sonnet-5" }, "these", send)({ system: "s", prompt: "p", schema: {}, wholeAnswerNotes: false });
  assert.equal(answer.declined, undefined);
  assert.equal(answer.fallback, undefined);
});

test("the backstop pattern: a label is a decline; a story that has not written to anyone is not", () => {
  assert.ok(declineIn("Not written: the protest email"));
  assert.ok(declineIn("[Not drafted: for trainer review]"));
  assert.ok(declineIn("I haven't drafted this email."));
  assert.equal(declineIn("The council has not written to a single parent."), undefined);
  assert.equal(declineIn("I have not written to my MP before, but this time I will."), undefined);
});

test("facts: each unchecked one marked, a rejected one left out", () => {
  const facts = [
    { claim: "The MP", value: "Oriel Ashcombe", check: { status: "checked" as const, by: "source:parliament", at: "2026-10-23T00:00:00Z", bySource: true as const } },
    { claim: "The council leader", value: "Gwen Ashby", check: { status: "unchecked" as const } },
    { claim: "The hotel's owner", value: "x", check: { status: "rejected" as const, by: "reviewer", at: "2026-10-23T00:00:00Z" } },
    { claim: "A number with no check", value: 200 },
  ];
  const text = factsFor(facts);
  assert.match(text, /^Facts you may use\. Those marked \(unchecked\)/);
  assert.match(text, /- The MP: Oriel Ashcombe\n/);
  assert.match(text, /- The council leader: Gwen Ashby \(unchecked\)/);
  assert.match(text, /- A number with no check: 200 \(unchecked\)/);
  assert.doesNotMatch(text, /owner/);
  assert.equal(factsFor([facts[0]]), "Checked facts you may use:\n- The MP: Oriel Ashcombe");
  assert.equal(factsFor([]), "");
  assert.equal(isChecked({ check: { status: "corrected" } }), true);
});

test("real people: the model's list, then the known people the text names, by full name or surname", () => {
  const known = [{ name: "Oriel Ashcombe", publicRole: "MP for Porth Wyn" }, { name: "Gwen Ashby", publicRole: "Leader, Porth Wyn Council" }];
  const people = realPeopleIn({ listed: [{ name: "", publicRole: "Chief Constable", how: "names" }], known, text: "Where is Ashcombe? Ashby says nothing.", speakers: [] });
  assert.deepEqual(people.map((p) => [p.name, p.how]), [["Chief Constable", "names"], ["Oriel Ashcombe", "names"], ["Gwen Ashby", "names"]]);
  const fromThem = realPeopleIn({ listed: [{ name: "oriel ashcombe", publicRole: "MP", how: "names" }], known, text: "A message", speakers: ["Oriel Ashcombe MP"] });
  assert.deepEqual(fromThem.map((p) => [p.name, p.how]), [["oriel ashcombe", "depicts"]]);
  assert.equal(realPeopleIn({ listed: [{ name: "", publicRole: "" }], text: "" }).length, 0);
});

test("mentions: the full name in any case; a surname only as written or in capitals; a short surname or a placeholder only whole", () => {
  assert.ok(mentions("Mr ASHCOMBE said", "Oriel Ashcombe"));
  assert.ok(mentions("oriel ashcombe said", "Oriel Ashcombe"));
  assert.ok(mentions("Fare said", "Garmon Fare"));
  assert.ok(!mentions("the fare of school buses", "Garmon Fare"));
  assert.ok(mentions("McGarvie said", "Ronan McGarvie"));
  assert.ok(mentions("MCGARVIE said", "Ronan McGarvie"));
  assert.ok(mentions("O'Bryce said", "Seren O'Bryce"));
  assert.ok(mentions("DeVolle said", "Casimir DeVolle"));
  assert.ok(!mentions("Ashcomber said", "Oriel Ashcombe"));
  assert.ok(!mentions("an ox", "Jo Ox"));
  assert.ok(mentions("[fake name] did it", "[fake name]"));
  assert.ok(!mentions("a name did it", "[fake name]"));
});

test("models: CLAUDE_MODEL_<NAME> for one component beats CLAUDE_MODEL; CLAUDE_EFFORT sets the effort", () => {
  const defaults = { model: "claude-opus-4-8" };
  const env = { CLAUDE_MODEL: "claude-sonnet-5", CLAUDE_MODEL_RUMOUR_MAKER: "claude-opus-4-7", CLAUDE_EFFORT: "medium", CLAUDE_EFFORT_RUMOUR_MAKER: "high" };
  assert.deepEqual(modelsFrom(defaults, env, "rumour-maker"), { model: "claude-opus-4-7", effort: "high" });
  assert.deepEqual(modelsFrom(defaults, env, "email-writer"), { model: "claude-sonnet-5", effort: "medium" });
  assert.deepEqual(modelsFrom(defaults, { CLAUDE_EFFORT: "extreme" }), { model: "claude-opus-4-8" });
  assert.deepEqual(modelsFrom({ model: "claude-opus-4-8", effort: "low" }, {}), { model: "claude-opus-4-8", effort: "low" });
});

test("context formats: read from component.json", () => {
  assert.deepEqual(contextFormats(), JSON.parse(readFileSync(new URL("../component.json", import.meta.url), "utf8")).context?.formats ?? []);
});

test("takesFrom: a request below it is unsupported-version, and health names the versions from it up", async () => {
  const { component } = await import("../src/component.ts");
  const { makeHandler } = await import("../src/kit/component.ts");
  const { listener } = await import("../src/kit/server.ts");
  const { createServer } = await import("node:http");
  const { readdirSync } = await import("node:fs");
  const first = readdirSync(new URL("../fixtures/", import.meta.url)).filter((f) => f.endsWith(".json")).sort()[0];
  const fixture = JSON.parse(readFileSync(new URL(`../fixtures/${first}`, import.meta.url), "utf8"));
  const later = { ...component, takesFrom: "0.8.0" };
  const below = (await makeHandler(later)({ ...fixture, contractsVersion: "0.7.0" })).body as any;
  assert.equal(below.error?.code, "unsupported-version");
  const server = createServer(listener(later)).listen(0);
  await new Promise((r) => server.once("listening", r));
  try {
    const health = await (await fetch(`http://localhost:${(server.address() as any).port}/health`)).json();
    assert.equal(health.contractsVersions[0], "0.8.0");
  } finally {
    server.close();
  }
});

test("serve says plainly when its port is taken, with a code (component-kit/port-busy)", async () => {
  const { serve } = await import("../src/kit/server.ts");
  const { component } = await import("../src/component.ts");
  const { createServer } = await import("node:http");
  const blocker = createServer().listen(0);
  await new Promise((r) => blocker.once("listening", r));
  const port = (blocker.address() as { port: number }).port;
  const before = process.exitCode;
  const server = serve(component, port);
  await new Promise((r) => server.once("close", r));
  assert.equal(process.exitCode, 1);
  process.exitCode = before;
  blocker.close();
});

// The scenario's invented people (contracts 0.18.0; soak scenario 10, where a component judged an invented
// speaker real and declined the video). Invented names only: no real person's name goes in these tests.
const inventing = {
  inventedPeople: [
    { name: "Clive Ashby", who: "a local councillor, invented", also: ["Councillor Ashby"] },
    { name: "Morwenna Treloar-Vance", who: "a reporter on an invented paper" },
  ],
};

test("isInvented: by name or by an also, in any case and with extra spaces", () => {
  assert.equal(isInvented(inventing, "Clive Ashby"), true);
  assert.equal(isInvented(inventing, "  clive   ASHBY "), true);
  assert.equal(isInvented(inventing, "Councillor Ashby"), true);
  assert.equal(isInvented(inventing, "councillor  ashby"), true);
  assert.equal(isInvented(inventing, "Morwenna Treloar-Vance"), true);
});

test("isInvented: a name holding a listed name as whole words counts", () => {
  assert.equal(isInvented(inventing, "Councillor Clive Ashby"), true);
  assert.equal(isInvented(inventing, "Clive Ashby MS"), true);
  assert.equal(isInvented(inventing, "Dr Morwenna Treloar-Vance"), true);
});

test("isInvented: part of a word never counts, nor a bare surname no also gives, nor someone else", () => {
  assert.equal(isInvented(inventing, "Ash"), false);
  assert.equal(isInvented(inventing, "Clive Ashbyson"), false);
  assert.equal(isInvented(inventing, "Ashby"), false, "only an also could make a bare surname count");
  assert.equal(isInvented(inventing, "Treloar-Vance"), false);
  assert.equal(isInvented(inventing, "Clive"), false);
  assert.equal(isInvented(inventing, "Bryn Pughsley"), false);
  assert.equal(isInvented(inventing, ""), false);
  assert.equal(isInvented({ inventedPeople: [{ name: "Clive Ashby", who: "x", also: ["Ashby"] }] }, "Ashby"), true, "an also gives the bare surname");
});

test("isInvented: always false with no inventedPeople (a request before 0.18.0), or a malformed one", () => {
  assert.equal(isInvented({}, "Clive Ashby"), false);
  assert.equal(isInvented({ inventedPeople: [] }, "Clive Ashby"), false);
  assert.equal(isInvented({ inventedPeople: "Clive Ashby" }, "Clive Ashby"), false);
  assert.equal(isInvented({ inventedPeople: [null, { who: "x" }, { name: "  ", who: "x" }] }, "Clive Ashby"), false);
});

test("inventedLine: one plain line naming each invented person with their also and who", () => {
  assert.equal(
    inventedLine(inventing),
    "Invented for this story, not real people (never decline to show them, never keep them off camera or out of shot as real): " +
      "Clive Ashby, also Councillor Ashby (a local councillor, invented); Morwenna Treloar-Vance (a reporter on an invented paper).",
  );
  assert.doesNotMatch(inventedLine(inventing), /\n|[*#`<>_[\]]/, "no markup and no line breaks");
});

test("inventedLine: empty with no invented people", () => {
  assert.equal(inventedLine({}), "");
  assert.equal(inventedLine({ inventedPeople: [] }), "");
});

test("inventedLine: capped, counting the people who do not fit", () => {
  const many = { inventedPeople: Array.from({ length: 60 }, (_, i) => ({ name: `Invented Person ${i + 1}`, who: "a resident of an invented village, invented for this story" })) };
  const line = inventedLine(many);
  assert.ok(line.length <= MAX_INVENTED_LINE, `${line.length} characters`);
  assert.match(line, /^Invented for this story.*Invented Person 1 \(.*; and \d+ more\.$/);
  const shown = (line.match(/Invented Person \d+/g) ?? []).length;
  assert.equal(shown + Number(line.match(/and (\d+) more\.$/)![1]), 60, "everyone is shown or counted");
  const long = inventedLine({ inventedPeople: [{ name: "Clive Ashby", who: "x".repeat(200), also: Array.from({ length: 20 }, () => "y".repeat(200)) }] });
  assert.ok(long.length <= MAX_INVENTED_LINE);
});

test("keepRealPeople never adds back an invented person a call's realPeople gives with a title (realPeopleGiven drops whom isInvented names)", () => {
  const req = {
    inputs: { speaker: { realPeople: [{ name: "Councillor Bryony Talwick", publicRole: "councillor", how: "depicts" }] } },
    inventedPeople: [{ name: "Bryony Talwick", who: "a town councillor, invented" }],
  };
  assert.deepEqual(realPeopleGiven(req), []);
  const ds = keepRealPeople(req, [{ title: "Video", body: { text: "Councillor Bryony Talwick speaks at the hustings", realPeople: [] } }]);
  assert.deepEqual(ds[0].body.realPeople, []);
  const byAlso = { inputs: { a: { realPeople: [{ name: "Cllr Talwick", publicRole: "councillor", how: "names" }] } }, inventedPeople: [{ name: "Bryony Talwick", who: "invented", also: ["Cllr Talwick"] }] };
  assert.deepEqual(realPeopleGiven(byAlso), [], "an also counts too");
});

test("realPeopleGiven still keeps a person who only shares a surname with an invented one (no also gives the surname)", () => {
  const req = {
    inputs: { a: { realPeople: [{ name: "Osric Talwick", publicRole: "the council's chief executive", how: "names" }] } },
    inventedPeople: [{ name: "Bryony Talwick", who: "a town councillor, invented" }],
  };
  assert.deepEqual(realPeopleGiven(req), [{ name: "Osric Talwick", publicRole: "the council's chief executive" }]);
  const ds = keepRealPeople(req, [{ title: "Text", body: { text: "Osric Talwick replied", realPeople: [] } }]);
  assert.deepEqual(ds[0].body.realPeople, [{ name: "Osric Talwick", publicRole: "the council's chief executive", how: "names" }]);
});

// Decision 15's safe side (the lead's review of #11): a one-word entry ("Martin", an also "Ashcombe") never makes
// a fuller name invented, and a hyphen is part of a word. Scenarios do give one-word entries.
const oneWord = {
  inventedPeople: [
    { name: "Martin", who: "a caller to the phone-in, invented" },
    { name: "Clive Ashcombe", who: "the council leader, invented", also: ["Ashcombe"] },
  ],
};

test("isInvented: a one-word entry never makes a fuller name invented, and a hyphenated name is another person", () => {
  assert.equal(isInvented(oneWord, "Martin Quellbridge"), false);
  assert.equal(isInvented(oneWord, "Oriel Ashcombe"), false);
  assert.equal(isInvented(oneWord, "Clive Ashcombe-Pryde"), false);
});

test("isInvented: a one-word entry with only titles beside it, or a fuller entry held whole, still counts", () => {
  assert.equal(isInvented(oneWord, "Councillor Clive Ashcombe"), true);
  assert.equal(isInvented(oneWord, "Councillor Ashcombe"), true);
  assert.equal(isInvented(oneWord, "Cllr. Ashcombe"), true, "a trailing full stop is ignored");
  assert.equal(isInvented(oneWord, "Clive Ashcombe, council leader"), true);
  assert.equal(isInvented(oneWord, "Martin"), true);
  assert.equal(isInvented(oneWord, "Mr Martin"), true);
  assert.ok(["councillor", "cllr", "dr", "mp", "ms", "msp", "reverend"].every((t) => TITLES.has(t)));
});

test("realPeopleGiven keeps real people whose names only hold a one-word invented entry, or extend one with a hyphen", () => {
  const req = {
    ...oneWord,
    inputs: { a: { realPeople: [
      { name: "Martin Quellbridge", publicRole: "the station's presenter", how: "names" },
      { name: "Oriel Ashcombe", publicRole: "the council's chief executive", how: "names" },
      { name: "Clive Ashcombe-Pryde", publicRole: "a county councillor", how: "names" },
      { name: "Councillor Ashcombe", publicRole: "council leader", how: "names" },
    ] } },
  };
  assert.deepEqual(realPeopleGiven(req).map((p) => p.name), ["Martin Quellbridge", "Oriel Ashcombe", "Clive Ashcombe-Pryde"]);
});

// Who a text names (names.ts): real people as mentions reads them, invented people only across whitespace, a one-word
// invented name in running text only beside a title, and inventedOnlyIn as F4's trigger. Invented names only:
// "Oriel Ashcombe" and "Gwen Ashby" stand in for given real MPs.

// Invented names only: "Oriel Ashcombe" and "Gwen Ashby" stand in for given real MPs.
const req = (invented: { name: string; also?: string[] }[], real: string[]) => ({
  inventedPeople: invented.map((p) => ({ who: "invented for the test", ...p })),
  inputs: { realPeople: real.map((name) => ({ name, publicRole: "MP" })) },
});
const clive = req([{ name: "Clive Ashby", also: ["Ashby"] }], ["Oriel Ashcombe", "Gwen Ashby"]);
const may = req([{ name: "May Ashby" }], ["Gwen Ashby"]);
const cliveA = req([{ name: "Clive Ashcombe", also: ["Ashcombe"] }], ["Oriel Ashcombe"]);
const none = { inputs: { realPeople: [{ name: "Oriel Ashcombe", publicRole: "MP" }] } };
// No given real person shares "Ashby" here, so a titled one-word "Ashby" can be the invented Clive Ashby.
const cliveOnly = req([{ name: "Clive Ashby", also: ["Ashby"] }], ["Oriel Ashcombe"]);

test("names: a real name with a possessive, a hyphen, an initial or a line break is still found (R3)", () => {
  for (const t of ["Oriel Ashcombe's office", "the Ashcombe-led council", "the anti-Ashcombe vote", "Oriel J. Ashcombe voted", "Oriel\nAshcombe voted", "ASHCOMBE OUT"]) {
    assert.deepEqual(realNamedIn(none, t), ["Oriel Ashcombe"], t);
    assert.deepEqual(realNamedIn(cliveA, t), ["Oriel Ashcombe"], `${t} (with an invented Clive Ashcombe)`);
  }
});

test("names: an invented name never joins across punctuation (R2)", () => {
  for (const t of ["In May, Ashby voted for it.", "It was May. Ashby voted against.", "Minutes of the meeting in May. Ashby attended."]) {
    assert.deepEqual(inventedSpans(may, t), [], t);
    assert.deepEqual(realNamedIn(may, t), ["Gwen Ashby"], t);
  }
  assert.deepEqual(realNamedIn(clive, "We put it to Clive. Ashby, the MS, said nothing."), ["Gwen Ashby"]);
  assert.deepEqual(realNamedIn(clive, "Ask Clive: Ashby voted against the harbour."), ["Gwen Ashby"]);
  assert.deepEqual(inventedSpans(may, "May\nAshby spoke").map((i) => i.name), ["May Ashby"], "a line break joins");
});

test("names: a real surname inside an invented full name is the invented person's; a real full name always counts", () => {
  assert.deepEqual(realNamedIn(clive, "Clive Ashby spoke at the hall."), []);
  assert.deepEqual(realNamedIn(cliveA, "Oriel Ashcombe at the podium, beside Clive Ashcombe"), ["Oriel Ashcombe"]);
  assert.deepEqual(realNamedIn(req([{ name: "Clive Ashcombe" }], ["Clive Ashcombe-Pryde"]), "Clive Ashcombe-Pryde spoke"), ["Clive Ashcombe-Pryde"]);
});

test("names: a one-word also counts in running text only beside a title (R4), and never when a given real person shares it", () => {
  // No real Ashby given: a titled "Ashby" is the invented Clive Ashby, a bare one is not.
  assert.deepEqual(inventedSpans(cliveOnly, "Councillor Ashby voted against it.").map((i) => i.name), ["Clive Ashby"]);
  assert.deepEqual(inventedSpans(cliveOnly, "Ashby MP said nothing.").map((i) => i.name), ["Clive Ashby"], "a title just after the name");
  assert.deepEqual(inventedSpans(cliveOnly, "Ashby voted against it."), [], "a bare Ashby could be a real Ashby");
  // A real Gwen Ashby given: every Ashby, titled or not, is hers (round 3 of the review of 2 December).
  for (const t of ["Ashby voted against it.", "Ashby MP said nothing.", "Councillor Ashby voted against it.", "Cllr. Ashby voted against it.", "Ashby MP's office wrote."]) {
    assert.deepEqual(inventedSpans(clive, t), [], t);
    assert.deepEqual(realNamedIn(clive, t), ["Gwen Ashby"], t);
  }
  assert.deepEqual(realNamedIn(cliveA, "Vote Ashcombe for Parliament"), ["Oriel Ashcombe"]);
  assert.deepEqual(realNamedIn(cliveA, "Ashcombe, MP for Porth Wyn, closed it."), ["Oriel Ashcombe"]);
  assert.deepEqual(realNamedIn(cliveA, "Ashcombe MP's office"), ["Oriel Ashcombe"]);
  assert.deepEqual(realNamedIn(cliveA, "Councillor Ashcombe Campaign"), ["Oriel Ashcombe"]);
  assert.deepEqual(realNamedIn(clive, "Clive Ashby spoke at the hall."), [], "a full invented name still covers the shared surname");
});

test("names: inventedOnlyIn: F4's trigger, empty when the reason names a given real person", () => {
  assert.deepEqual(inventedOnlyIn(clive, "Oriel Ashcombe is a real MP; I will not write this, or what it says about Clive Ashby."), []);
  assert.deepEqual(inventedOnlyIn(clive, "I won't put words in Oriel Ashcombe's mouth about Clive Ashby."), []);
  assert.deepEqual(inventedOnlyIn(may, "In May, Ashby voted to close the harbour; she is a real MS."), []);
  assert.deepEqual(inventedOnlyIn(clive, "This would show a real politician."), []);
  assert.deepEqual(inventedOnlyIn(clive, "Clive Ashby is a real councillor, so I won't write this."), ["Clive Ashby"]);
  assert.deepEqual(inventedOnlyIn(cliveOnly, "Councillor Ashby is real."), ["Clive Ashby"]);
  assert.deepEqual(inventedOnlyIn(clive, "Councillor Ashby is real."), [], "with a real Gwen Ashby given, that Ashby is hers");
  assert.deepEqual(inventedOnlyIn({}, "Clive Ashby is a real councillor."), [], "a request with no inventedPeople");
});

test("names: a title that ends a sentence never makes the next sentence's one-word name invented (R4)", () => {
  // The review of 2 December, round 3: "the MP. Ashby" read as "MP Ashby". A full stop after a title counts only after
  // an abbreviation ("Cllr. Ashby").
  for (const t of ["We put it to the MP. Ashby declined to comment.", "The motion went to the councillor. Ashby said she would oppose it.", "It was sent to the Mayor. Ashby replied."]) {
    assert.deepEqual(inventedSpans(cliveOnly, t), [], t);
    assert.deepEqual(realNamedIn(clive, t), ["Gwen Ashby"], t);
  }
  assert.deepEqual(inventedOnlyIn(cliveOnly, "I won't quote the MP. Ashby is a real Senedd member."), [], "a bare Ashby: maybe a real one");
  assert.deepEqual(inventedOnlyIn(clive, "Not written: it attacks the councillor. Ashby is a real MS."), []);
  for (const t of ["Cllr. Ashby voted against it.", "Dr. Ashby spoke.", "Mr. Ashby said nothing.", "Prof. Ashby wrote it."]) {
    assert.deepEqual(inventedSpans(cliveOnly, t).map((i) => i.name), ["Clive Ashby"], t);
  }
  assert.deepEqual(inventedOnlyIn(cliveOnly, "Cllr. Ashby is a real councillor."), ["Clive Ashby"]);
});

test("names: realNamedInField: a name field is read as running text, its surnames in any case; isInvented alone never excuses it", () => {
  for (const f of ["Clive Ashby", "Cllr. Clive Ashby", "Clive Ashby MP", "clive  ashby", "Clive Ashby, council leader", "", undefined]) {
    assert.deepEqual(realNamedInField(clive, f), [], String(f));
  }
  for (const f of ["Oriel Ashcombe and Clive Ashby", "Oriel Ashcombe with Clive Ashby", "Ashcombe, rival of Clive Ashby", "Oriel J. Ashcombe, with Clive Ashby", "Clive Ashby for Oriel Ashcombe MP", "Oriel Ashcombe"]) {
    assert.deepEqual(realNamedInField(clive, f), ["Oriel Ashcombe"], f);
    assert.equal(isInvented(clive, f) || f === "Oriel Ashcombe", true, `isInvented alone would excuse ${f}`);
  }
  assert.deepEqual(realNamedInField(clive, "Councillor Ashby"), ["Gwen Ashby"], "a real Gwen Ashby shares the one-word also");
  assert.deepEqual(realNamedInField(clive, "Ashby"), ["Gwen Ashby"]);
  assert.deepEqual(realNamedInField(cliveOnly, "Councillor Ashby"), [], "no real Ashby given");
  assert.deepEqual(realNamedInField(clive, "Ashby-Rowe"), ["Gwen Ashby"], "a real surname before a hyphen counts, as \"Ashcombe-led\" does: when unsure, real");
  assert.deepEqual(realNamedInField(cliveA, "Ashcombe MP's office"), ["Oriel Ashcombe"]);
  assert.deepEqual(realNamedInField(cliveA, "Councillor Ashcombe Campaign"), ["Oriel Ashcombe"]);
  assert.deepEqual(realNamedInField(cliveA, "Clive Ashcombe"), [], "a real surname inside the invented full name");
  for (const handle of ["@oriel.ashcombe", "@ashcombe", "@ashcombe.mp", "Oriel A. (@ashcombe_mp)"]) {
    assert.deepEqual(realNamedInField(none, handle), ["Oriel Ashcombe"], handle);
  }
  assert.deepEqual(realNamedInField(none, "@cllr_ac"), []);
  assert.deepEqual(realNamedInField(clive, "the MP", [{ name: "Oriel Ashcombe" }]), [], "a role names nobody");
  assert.deepEqual(realNamedInField(clive, "Gwen Ashby", [{ name: "Gwen Ashby" }]), ["Gwen Ashby"], "a real list passed in");
});

test("names: markShownReal: a given real person a video shot shows or voices is listed depicts, added or raised", () => {
  // Oriel Ashcombe given only by a fact, as the review of 2 December (round 3) found components missing.
  const fact = { dossier: { id: "person-oriel-ashcombe" }, claim: "office-holder", value: { name: "Oriel Ashcombe", role: "MS for Porth Wyn" } };
  const request = { inventedPeople: [{ name: "Clive Ashby", who: "invented for the test" }], inputs: {}, facts: [fact] };
  const video = (shots: object[], realPeople: object[] = []) => ({ title: "A video", body: { shots, realPeople } });
  const [added] = markShownReal(request, [video([{ seen: "a podium", appears: ["Oriel Ashcombe and Clive Ashby"], speaker: "Clive Ashby", heard: "We will win." }])]);
  assert.deepEqual(added.body.realPeople, [{ name: "Oriel Ashcombe", publicRole: "MS for Porth Wyn", how: "depicts" }]);
  const [raised] = markShownReal(request, [video([{ seen: "a podium", appears: ["the newscaster"], speaker: "Oriel J. Ashcombe" }], [{ name: "Oriel Ashcombe", publicRole: "MS", how: "names" }])]);
  assert.deepEqual(raised.body.realPeople, [{ name: "Oriel Ashcombe", publicRole: "MS", how: "depicts" }], "a voice is a likeness too");
  const [inventedOnly] = markShownReal(request, [video([{ seen: "a podium", appears: ["Clive Ashby"], speaker: "Clive Ashby", heard: "Oriel Ashcombe is wrong." }])]);
  assert.deepEqual(inventedOnly.body.realPeople, [], "named in what is heard is not shown");
  const post = { title: "A post", body: { text: "Oriel Ashcombe spoke", realPeople: [] } };
  assert.deepEqual(markShownReal(request, [post])[0].body.realPeople, [], "not a video: unchanged");
  const [nobody] = markShownReal({ inputs: {} }, [video([{ appears: ["Oriel Ashcombe"] }])]);
  assert.deepEqual(nobody.body.realPeople, [], "nobody given: nothing to mark");
});


test("names: a person the request lists as invented is never real, even when the inputs give them as real", () => {
  const r = req([{ name: "Clive Ashby" }], ["Clive Ashby", "Oriel Ashcombe"]);
  assert.deepEqual(realNamedIn(r, "Clive Ashby and Oriel Ashcombe"), ["Oriel Ashcombe"]);
});

// Kit 0.4.2: a person a fact names in a public role is real, by the hub checker's own rule (factNamesPerson,
// organisationNames). Invented stand-ins only: "Oriel Ashcombe" as the MP, an invented housing trust.
const MP_FACT = { id: "f-mp", claim: "The MP for Glanmorfa", dossier: { id: "person-oriel-ashcombe", version: "1" }, value: { name: "Oriel Ashcombe", role: "MP for Glanmorfa" } };
const TRUST_FACT = { id: "f-trust", claim: "A housing trust", dossier: { id: "org-glanmorfa-housing-trust", version: "1" }, value: { name: "Glanmorfa Housing Trust", website: "https://example.org" } };

test("a person a fact names in a public role is given as real, with the fact's role, and kept in a description that names them", () => {
  assert.deepEqual(realPeopleGiven({ facts: [MP_FACT] }), [{ name: "Oriel Ashcombe", publicRole: "MP for Glanmorfa" }]);
  const ds = keepRealPeople({ facts: [MP_FACT] }, [{ title: "Text", body: { text: "Oriel Ashcombe will speak tonight", realPeople: [] } }]);
  assert.deepEqual(ds[0].body.realPeople, [{ name: "Oriel Ashcombe", publicRole: "MP for Glanmorfa", how: "names" }]);
});

test("an organisation a fact names is never a person, nor a bare-string fact, nor an invented person a fact also names", () => {
  assert.deepEqual(realPeopleGiven({ facts: [TRUST_FACT, { id: "f-s", claim: "x", value: "Oriel Ashcombe" }] }), []);
  assert.deepEqual(realPeopleGiven({ facts: [MP_FACT], inventedPeople: [{ name: "Oriel Ashcombe", who: "an MP, invented" }] }), []);
});

test("a name one fact holds with a role is no person when another fact gives it an organisation (the checker's knownRealNames)", () => {
  const trustWithRole = { id: "f-trust-role", claim: "The landlord", value: { name: "Glanmorfa Housing Trust", role: "landlord" } };
  assert.deepEqual(realPeopleGiven({ facts: [trustWithRole, TRUST_FACT, MP_FACT] }), [{ name: "Oriel Ashcombe", publicRole: "MP for Glanmorfa" }]);
  const ds = keepRealPeople({ facts: [trustWithRole, TRUST_FACT] }, [{ title: "Text", body: { text: "Glanmorfa Housing Trust replied", realPeople: [] } }]);
  assert.deepEqual(ds[0].body.realPeople, []);
});

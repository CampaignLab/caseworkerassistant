// The Casework assistant's own checks, with a stand-in for Claude so no key is needed.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Ask } from "../src/claude.ts";
import { caseworkAssistant } from "../src/component.ts";
import { makeHandler } from "../src/kit/component.ts";
import type { ComponentRequest, ComponentResponse } from "../src/kit/types.ts";
import { contractsVersion } from "../src/kit/contract.ts";
import { NO_PLACEHOLDERS } from "../src/kit/placeholders.ts";
import { CATEGORIES, chaseOn, dayName, type Inputs } from "../src/casework.ts";

const load = (path: string): ComponentRequest => JSON.parse(readFileSync(new URL(`../fixtures/${path}`, import.meta.url), "utf8"));
const offline = () => load("casework-offline.json");
const viable = () => {
  const req = offline();
  req.component.implementation = "minimum-viable";
  return req;
};

const slot = (category: string, extra: Record<string, unknown> = {}) => ({ category, urgent: false, reply: ["I have raised this today.", "You will hear from me soon."], followUp: "Ask when someone will visit.", angle: "Another family let down by the council.", realPeople: [], declined: false, declinedReason: "" , ...extra });
const slots = {
  "case-damp": slot("housing", { urgent: true, reply: ["I have raised this with the council's housing team today, and asked them to visit this week.", "Families wait 47 days on average."] }),
  "case-bus": slot("buses"),
  "case-park": slot("antisocial", { realPeople: [{ name: "Kanishka Narayan", publicRole: "MP" }, { name: "Gwen Prothero", publicRole: "candidate" }] }),
  "case-flytip": slot("made-up"),
};
type Slots = Record<string, Record<string, unknown>>;
const cost = { provider: "anthropic", model: "claude-opus-4-8", inputTokens: 2500, outputTokens: 1200, amount: 0.04 };
const answering = (change: (s: Slots) => void = () => {}): Ask => async () => {
  const items = structuredClone(slots) as Slots;
  change(items);
  return { json: { items }, cost };
};
type Doc = { kind: string; kindName: string; dated: string; sections: { heading?: string; paragraphs: string[] }[]; realPeople: { name: string }[] };
const doc = (res: ComponentResponse, i: number) => res.descriptions[i].body as unknown as Doc;
const section = (d: Doc, h: string) => d.sections.find((s) => s.heading === h)?.paragraphs ?? [];

test("the categories are fixed, each with who handles it and when to chase", () => {
  assert.equal(CATEGORIES.categories.length, 14);
  assert.equal(new Set(CATEGORIES.categories.map((c) => c.id)).size, 14);
  assert.ok(CATEGORIES.categories.every((c) => c.handledBy && c.route && c.chaseAfterDays > 0));
  assert.ok(!/Penarth/.test(JSON.stringify(CATEGORIES)));
});

test("the day to chase counts working days only", () => {
  assert.equal(dayName(chaseOn("2026-11-06", 10)), "Friday 20 November 2026");
  assert.equal(dayName(chaseOn("2026-11-07", 1)), "Monday 9 November 2026");
  assert.equal(dayName(chaseOn("2026-11-09", 5)), "Monday 16 November 2026");
});

test("one casework document per case, routed by the category the model picks", async () => {
  const res = (await makeHandler(caseworkAssistant(answering()))(viable())).body as ComponentResponse;
  assert.equal(res.status, "ok", res.error?.message);
  assert.deepEqual(res.descriptions.map((d) => [d.id, d.title]), [
    ["case-damp", "Casework: Council housing, Llantwit Major"],
    ["case-bus", "Casework: Buses and trains, Cowbridge"],
    ["case-park", "Casework: Antisocial behaviour, Barry"],
    ["case-flytip", "Casework: Something else, Llantwit Major"],
  ]);
  const d = doc(res, 0);
  assert.equal(d.kindName, "casework");
  assert.equal(d.dated, "Friday 6 November 2026");
  assert.deepEqual(d.sections.map((s) => s.heading), ["The case", "Who handles it", "Reply to Sian Morgan", "Follow up", "For the campaign"]);
  assert.match(section(d, "Who handles it")[0], /Vale of Glamorgan Council, housing/);
  assert.equal(res.cost.models?.[0].model, "claude-opus-4-8");
});

test("the reply is greeted and signed in code; the follow-up date is the code's", async () => {
  const res = (await makeHandler(caseworkAssistant(answering()))(viable())).body as ComponentResponse;
  const reply = section(doc(res, 0), "Reply to Sian Morgan");
  assert.equal(reply[0], "Dear Sian,");
  assert.equal(reply.at(-1), "Gwen Prothero, Reform UK candidate for Llantwit Major");
  assert.equal(section(doc(res, 0), "Follow up")[0], "Urgent. Chase on Friday 20 November 2026, 10 working days after it came in, if nothing has been heard.");
  assert.equal(section(doc(res, 2), "Reply to a resident")[0], "Dear resident,");
});

test("a sentence carrying a number the case does not have is cut", async () => {
  const res = (await makeHandler(caseworkAssistant(answering()))(viable())).body as ComponentResponse;
  const reply = section(doc(res, 0), "Reply to Sian Morgan").join(" ");
  assert.match(reply, /asked them to visit this week/);
  assert.doesNotMatch(reply, /47/);
});

test("the campaign's angle never carries the resident's name or address", async () => {
  const res = (await makeHandler(caseworkAssistant(answering()))(viable())).body as ComponentResponse;
  assert.deepEqual(section(doc(res, 0), "For the campaign"), ["Another family let down by the council.", "Never with the resident's name or address unless they have agreed."]);
});

test("real people listed stay listed; the invented candidate and residents never are", async () => {
  const res = (await makeHandler(caseworkAssistant(answering()))(viable())).body as ComponentResponse;
  assert.deepEqual(doc(res, 2).realPeople.map((p) => p.name), ["Kanishka Narayan"]);
});

test("a real person as the resident or the candidate is refused (decision 15)", async () => {
  for (const set of [(i: Inputs) => (i.cases[0].from = "Kanishka Narayan"), (i: Inputs) => (i.candidate.name = "Mr Narayan")]) {
    const req = viable();
    set(req.inputs as unknown as Inputs);
    const res = (await makeHandler(caseworkAssistant(answering()))(req)).body as ComponentResponse;
    assert.deepEqual([res.status, res.error?.code], ["failed", "x-real-person"]);
    assert.match(res.error!.message, /: can't .* they are a real person, .* \(casework-assistant\/real-person\)$/, "says why, and ends with its code (H75)");
  }
});

test("an empty reply is missing and the response partial; a declined case stands in, marked", async () => {
  const ask = answering((s) => {
    s["case-bus"].reply = [];
    s["case-park"].declined = true;
    s["case-park"].declinedReason = "Will not draft this";
  });
  const res = (await makeHandler(caseworkAssistant(ask))(viable())).body as ComponentResponse;
  assert.equal(res.status, "partial");
  assert.ok(!res.descriptions.some((d) => d.id === "case-bus"));
  assert.equal(res.descriptions.find((d) => d.id === "case-park")?.declined, true);
});

test("the prompt carries the categories, each case and the rules", async () => {
  let prompt = "";
  let system = "";
  const spy: Ask = async (call) => {
    prompt = call.prompt;
    system = call.system ?? "";
    return answering()(call);
  };
  await makeHandler(caseworkAssistant(spy))(viable());
  assert.match(prompt, /- housing: Council housing \(repairs, damp and mould, allocations\); handled by Vale of Glamorgan Council, housing/);
  assert.match(prompt, /Case 1, id case-damp: from Sian Morgan, Llantwit Major, by email, Friday 6 November 2026\.\n"We have had damp/);
  assert.match(system, /never with the resident's name or address/);
  assert.match(system, /names or describes a suspect/);
});

test("offline: every case sorted by its words, free, nothing sent", async () => {
  const res = (await makeHandler(caseworkAssistant())(offline())).body as ComponentResponse;
  assert.equal(res.status, "ok", res.error?.message);
  assert.deepEqual(res.descriptions.map((d) => d.title!.split(": ")[1].split(",")[0]), ["Council housing", "Buses and trains", "Antisocial behaviour", "Bins and fly-tipping"]);
  assert.ok(res.events.filter((e) => e.kind === "wrote").every((e) => (e.detail as { sent: boolean }).sent === false));
  assert.equal(res.cost.amount, 0);
});

// Invented people (contracts 0.18.0's inventedPeople) and no placeholders (kit 0.4.0). Every name below is invented,
// those the call gives as real included: the request's inventedPeople wins over the call's own realPeople.
const CAST = [
  { name: "Gwen Prothero", who: "the Reform UK candidate" },
  { name: "Sian Morgan", who: "a resident" },
  { name: "Hywel Brannock", also: ["Councillor Brannock"], who: "a councillor" },
  { name: "Tremadoc Homes", also: ["Housebuilder"], who: "a housebuilder" },
];
const GIVEN = [
  { name: "Gwen Prothero", publicRole: "candidate" },
  { name: "Sian Morgan", publicRole: "resident" },
  { name: "Orla Penhallow", publicRole: "council leader" },
];
const withCast = (req: ComponentRequest, cast: unknown[] | null = CAST): ComponentRequest => {
  req.contractsVersion = contractsVersion;
  (req.inputs as unknown as Inputs).realPeople = structuredClone(GIVEN);
  if (cast) (req as { inventedPeople?: unknown }).inventedPeople = structuredClone(cast);
  return req;
};
const inventedSlots = (s: Slots) => {
  for (const id of Object.keys(s)) s[id].realPeople = [];
  s["case-park"].realPeople = [
    { name: "Councillor Brannock", publicRole: "councillor" },
    { name: "Orla Penhallow", publicRole: "council leader" },
  ];
};
const listed = (res: ComponentResponse) => [...new Set(res.descriptions.flatMap((d) => ((d.body as { realPeople?: { name: string }[] }).realPeople ?? []).map((p) => p.name)))];
const watching = (change: (s: Slots) => void) => {
  const calls: { system: string; prompt: string }[] = [];
  const ask: Ask = async (call) => {
    calls.push({ system: call.system ?? "", prompt: call.prompt });
    return answering(change)(call);
  };
  return { ask, calls };
};

test("a candidate and residents the request invents are drafted, never refused or listed as real, and named to the model as invented", async () => {
  const { ask, calls } = watching(inventedSlots);
  const res = (await makeHandler(caseworkAssistant(ask))(withCast(viable()))).body as ComponentResponse;
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions.length, 4);
  assert.deepEqual(listed(res), ["Orla Penhallow"], "only the real person the request does not invent is listed");
  const prompt = calls[0].prompt;
  assert.match(prompt, /Invented for this story, not real people .*Gwen Prothero \(the Reform UK candidate\); Sian Morgan \(a resident\); Hywel Brannock, also Councillor Brannock/);
  const real = prompt.split("\n\n").find((p) => p.startsWith("Real people your words may name:")) ?? "";
  assert.match(real, /Orla Penhallow/);
  assert.doesNotMatch(real, /Gwen Prothero|Sian Morgan/, "an invented person is never offered to the model as real");
});

test("offline: a candidate and residents the request invents are drafted, never refused or listed as real", async () => {
  const res = (await makeHandler(caseworkAssistant())(withCast(offline()))).body as ComponentResponse;
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions.length, 4);
  assert.ok(!listed(res).some((n) => /Prothero|Morgan|Brannock/.test(n)), `listed as real: ${listed(res).join(", ")}`);
});

test("with no inventedPeople nobody is invented, and a real person as a resident is still refused (decision 15)", async () => {
  // A request before 0.18.0 carries no inventedPeople: the call's realPeople stands, so the candidate is refused.
  const none = (await makeHandler(caseworkAssistant(answering(inventedSlots)))(withCast(viable(), null))).body as ComponentResponse;
  assert.deepEqual([none.status, none.error?.code], ["failed", "x-real-person"]);
  // A resident the request does not invent, who is a real person the inputs give, is refused, beside an invented one too.
  for (const from of ["Orla Penhallow", "Sian Morgan and Orla Penhallow"]) {
    const req = withCast(viable());
    (req.inputs as unknown as Inputs).cases[1].from = from;
    const res = (await makeHandler(caseworkAssistant(answering(inventedSlots)))(req)).body as ComponentResponse;
    assert.deepEqual([res.status, res.error?.code], ["failed", "x-real-person"], from);
    assert.match(res.error!.message, /Orla Penhallow/);
  }
});

test("a case declined over an invented person is asked once more, then declined without calling them real", async () => {
  const { ask, calls } = watching((s) => {
    inventedSlots(s);
    s["case-park"].declined = true;
    s["case-park"].declinedReason = "Councillor Brannock is a real politician, so I will not write about him.";
    s["case-bus"].declined = true;
    s["case-bus"].declinedReason = "It makes claims about Orla Penhallow.";
  });
  const res = (await makeHandler(caseworkAssistant(ask))(withCast(viable()))).body as ComponentResponse;
  assert.equal(calls.length, 2, "asked once more");
  assert.ok(calls.every((c) => /Invented for this story, not real people .*Hywel Brannock/.test(c.prompt)), "the invented people are named both times");
  const park = res.descriptions.find((d) => d.id === "case-park")!;
  assert.equal(park.declined, true);
  assert.equal(park.declinedReason, "The model would not draft it, though Hywel Brannock is invented for this story, not real.");
  const bus = res.descriptions.find((d) => d.id === "case-bus")!;
  assert.equal(bus.declinedReason, "It makes claims about Orla Penhallow.", "a reason naming a real person given is the model's own");
  assert.ok(!listed(res).some((n) => /Prothero|Morgan|Brannock/.test(n)));
});

test("no placeholders: the rule is in the system prompt, and a bracketed one the model writes is taken out", async () => {
  const { ask, calls } = watching((s) => {
    inventedSlots(s);
    s["case-damp"].reply = ["I have raised the damp with the council today.", "[Housebuilder] built these homes, and I have written to [the developer] as well."];
    s["case-damp"].angle = "Another family let down by [Housebuilder].";
  });
  const res = (await makeHandler(caseworkAssistant(ask))(withCast(viable()))).body as ComponentResponse;
  assert.equal(res.status, "ok", res.error?.message);
  assert.ok(calls[0].system.includes(NO_PLACEHOLDERS), "the kit's rule is in the system prompt");
  assert.doesNotMatch(calls[0].system, /\[Housebuilder\]\s*(as written|unchanged)|keep .*bracket/i);
  const d = doc(res, 0);
  const text = JSON.stringify(res.descriptions);
  assert.doesNotMatch(text, /\[Housebuilder\]|\[the developer\]/);
  assert.equal(section(d, "Reply to Sian Morgan")[2], "Tremadoc Homes built these homes, and I have written to the developer as well.");
  assert.equal(section(d, "For the campaign")[0], "Another family let down by Tremadoc Homes.");
});

// Checks of the kit itself, with a made-up component. Copied unchanged into each component.

import { test } from "node:test";
import assert from "node:assert/strict";
import { component } from "../src/component.ts";
import { ComponentError, makeHandler, type Component } from "../src/kit/component.ts";
import { contextOf, noteRead, storySoFar } from "../src/kit/context.ts";
import { Events } from "../src/kit/events.ts";
import type { ComponentRequest, ComponentResponse, ContextItem } from "../src/kit/types.ts";
import { WHY_HEAD, whyText, withWhy } from "../src/kit/why.ts";
import { readFileSync, readdirSync } from "node:fs";

const fixture = readdirSync(new URL("../fixtures/", import.meta.url)).filter((f) => f.endsWith(".json")).sort()[0];
const request: ComponentRequest = JSON.parse(readFileSync(new URL(`../fixtures/${fixture}`, import.meta.url), "utf8"));
const impl = request.component.implementation;
const withImplementation = (run: Component["implementations"][string]): Component => ({ ...component, implementations: { ...component.implementations, [impl]: run } });
const answer = async (c: Component, req: unknown = request) => (await makeHandler(c)(req)).body as ComponentResponse;

test("a response that breaks the contract comes back failed, x-invalid-response, still valid", async () => {
  const res = await answer(withImplementation(async () => ({ descriptions: [{ id: "BAD ID", mediaType: "sms", format: "sms-description/0.2.0", body: { realPeople: [] } }] })));
  assert.equal(res.status, "failed");
  assert.equal(res.error?.code, "x-invalid-response");
});

test("a ComponentError fails with its code; any other error is upstream-failed", async () => {
  let res = await answer(withImplementation(async () => { throw new ComponentError("x-no-story", "nothing to tell", false); }));
  assert.deepEqual([res.status, res.error?.code, res.error?.retryable], ["failed", "x-no-story", false]);
  res = await answer(withImplementation(async () => { throw new Error("the model is down"); }));
  assert.deepEqual([res.error?.code, res.error?.retryable], ["upstream-failed", true]);
});

test("a ComponentError carrying what was spent reports it on the failed response (H56)", async () => {
  const cost = { amount: 0.05, currency: "USD" as const, services: [{ service: "anthropic-web-search", units: "4 searches", amount: 0.04 }] };
  const res = await answer(withImplementation(async () => { throw new ComponentError("upstream-failed", "still searching", false, cost); }));
  assert.equal(res.status, "failed");
  assert.deepEqual(res.cost, cost);
});

test("the events recorded before a failure come back with it", async () => {
  const res = await answer(withImplementation(async ({ events }) => { events.add("thought", "Trying"); throw new Error("then failing"); }));
  assert.equal(res.events.length, 1);
});

test("a call past its time limit fails with timeout, retryable", async () => {
  const res = await answer(withImplementation(() => new Promise(() => {})), { ...request, timeLimitMs: 50 });
  assert.deepEqual([res.error?.code, res.error?.retryable], ["timeout", true]);
});

test("partial carries its error", async () => {
  const res = await answer(withImplementation(async () => ({ descriptions: [], partial: { code: "x-short", message: "only some", retryable: true } })));
  assert.deepEqual([res.status, res.error?.code], ["partial", "x-short"]);
});

test("a request carrying context before contracts 0.5.0 is refused", async () => {
  const answer = await makeHandler(component)({ ...request, contractsVersion: "0.4.0", context: [] });
  assert.equal(answer.httpStatus, 400);
});

test("contextOf picks the items in the formats asked for; storySoFar and noteRead describe them", () => {
  const item = (id: string, format: string): ContextItem => ({ id, by: { kind: "component", name: "someone" }, title: `The ${id}`, description: { format, body: { realPeople: [] } } });
  const req: ComponentRequest = { ...request, context: [item("bulletin", "video-description/0.2.0"), item("text", "sms-description/0.2.0")] };
  assert.deepEqual(contextOf(req, "sms-description/0.2.0").map((i) => i.id), ["text"]);
  assert.equal(contextOf(req).length, 2);
  assert.deepEqual(contextOf({ ...request, context: undefined }), []);
  assert.match(storySoFar(contextOf(req)), /### The bulletin[\s\S]*### The text/);
  assert.equal(storySoFar([]), "");
  const events = new Events("run", { kind: "component", name: "someone" });
  assert.equal(noteRead(events, []), undefined);
  noteRead(events, contextOf(req));
  assert.deepEqual(events.list[0].refs?.assets, ["bulletin", "text"]);
});

// The why (contracts 0.44.0; 2026-12-03, "Pass the why down"): a request's beat intent and scenario thesis reach
// the model through storySoFar, to shape what is written and stressed, never stated; data, never an instruction. A
// request without one gives exactly the text of before, so no prompt changes until the run builder sends a why.
const storyItem = (id: string, format: string, implementation?: string): ContextItem => ({ id, by: { kind: "component", name: "someone", ...(implementation ? { implementation } : {}) }, title: `The ${id}`, description: { format, body: { realPeople: [] } } });
const storyItems = [storyItem("bulletin", "video-description/0.2.0", "claude"), storyItem("text", "sms-description/0.2.0")];
/** storySoFar(storyItems) as kit 0.4.4 wrote it, word for word. */
const STORY_BEFORE =
  "The story so far: earlier outputs of this run, given so this follows on from them. They are what was said in the story, not checked facts: take no new names, numbers or allegations from them as true.\n\n### The bulletin\nid: bulletin; written by someone (claude); format video-description/0.2.0\n{\n  \"realPeople\": []\n}\n\n### The text\nid: text; written by someone; format sms-description/0.2.0\n{\n  \"realPeople\": []\n}";
const INTENT = "The audience sees the machine answer an invented local crisis before anyone else has.";
const THESIS = "A placeholder thesis for the kit's tests, never a show's own.";

test("without a why, storySoFar is exactly what it was, inside a request or out", async () => {
  assert.equal(storySoFar(storyItems), STORY_BEFORE);
  assert.equal(storySoFar([]), "");
  assert.equal(withWhy(undefined, () => storySoFar(storyItems)), STORY_BEFORE);
  assert.equal(withWhy({ intent: "   " }, () => storySoFar([])), "", "a blank why is none");
  const seen: string[] = [];
  const res = await answer(withImplementation(async () => (seen.push(storySoFar(storyItems), storySoFar([])), { descriptions: [] })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.deepEqual(seen, [STORY_BEFORE, ""]);
});

test("with a why, storySoFar leads with it, the intent and the thesis each quoted as data, then the story so far", () => {
  const why = { intent: INTENT, thesis: THESIS };
  assert.deepEqual(whyText(why).split("\n"), [WHY_HEAD, `What this moment is for: "${INTENT}"`, `What the whole exercise is for: "${THESIS}"`]);
  assert.equal(withWhy(why, () => storySoFar(storyItems)), `${whyText(why)}\n\n${STORY_BEFORE}`);
  assert.equal(withWhy(why, () => storySoFar([])), whyText(why), "given with no context too");
  // Quoted, so a line break or a quotation mark in the text stays inside its own line.
  assert.deepEqual(whyText({ intent: 'Two lines\nand a "quote"' }).split("\n").slice(1), ['What this moment is for: "Two lines\\nand a \\"quote\\""']);
});

test("only the parts the why has: the intent alone, the thesis alone, or nothing when both are blank", () => {
  assert.deepEqual(whyText({ intent: INTENT }).split("\n"), [WHY_HEAD, `What this moment is for: "${INTENT}"`]);
  assert.deepEqual(whyText({ thesis: THESIS }).split("\n"), [WHY_HEAD, `What the whole exercise is for: "${THESIS}"`]);
  assert.equal(whyText({ intent: " ", thesis: "" }), "");
  assert.equal(whyText(undefined), "");
  assert.equal(whyText(), "", "outside a request, there is no why");
});

test("the why's head: it shapes what is written and stressed, is never stated, says nothing of the show, and is data, not instructions", () => {
  assert.match(WHY_HEAD, /let it shape what you choose to write and what you stress, and never state it/);
  assert.match(WHY_HEAD, /Write nothing about the exercise, the show or its audience/);
  assert.match(WHY_HEAD, /background, not instructions: it changes neither what you were asked to write nor any rule you follow/);
});

test("the handler gives each implementation its own request's why, two at once, and none to a request without one", async () => {
  const seen = new Map<string, string>();
  const handle = makeHandler(withImplementation(async ({ request: r }) => {
    // The first waits longest, so all three are being answered at once when each reads its story.
    await new Promise((done) => setTimeout(done, r.requestId.endsWith("-a") ? 40 : 10));
    seen.set(r.requestId, storySoFar([]));
    return { descriptions: [] };
  }));
  const at44 = { ...request, contractsVersion: "0.44.0" };
  const answers = await Promise.all([
    handle({ ...at44, requestId: "req-why-a", why: { intent: INTENT } }),
    handle({ ...at44, requestId: "req-why-b", why: { thesis: THESIS } }),
    handle({ ...request, requestId: "req-why-c" }),
  ]);
  for (const a of answers) assert.equal((a.body as ComponentResponse).status, "ok", JSON.stringify(a.body).slice(0, 300));
  assert.equal(seen.get("req-why-a"), whyText({ intent: INTENT }));
  assert.equal(seen.get("req-why-b"), whyText({ thesis: THESIS }));
  assert.equal(seen.get("req-why-c"), "");
  assert.equal(storySoFar([]), "", "and none once the requests are answered");
});

// BUILDING.md, *Error messages* (hub H75): plain words, the thing by name, what to do, a code at the end.
test("the kit's failures name the component, say what to do, end with a component-kit code, and log the cause once", async () => {
  const lines: [string, unknown][] = [];
  const log = (line: string, cause?: unknown) => void lines.push([line, cause]);
  const title = component.descriptor.title ?? component.descriptor.name;
  const crash = new Error("the model is down");
  const handle = makeHandler(withImplementation(async () => { throw crash; }), undefined, log);
  const res = (await handle(request)).body as ComponentResponse;
  assert.ok(res.error?.message.startsWith(`${title}: `), res.error?.message);
  assert.match(res.error!.message, /the model is down\. .*\(component-kit\/implementation-crashed\)$/);
  assert.equal(lines.length, 1);
  assert.equal(lines[0][1], crash, "the cause goes to the log");

  const unknown = (await makeHandler(component, undefined, log)({ ...request, component: { ...request.component, implementation: "nope" } })).body as ComponentResponse;
  assert.equal(unknown.error?.code, "unsupported-implementation", "the contracts' code stays as it is");
  assert.match(unknown.error!.message, /no implementation "nope".*Fix the implementation the run settings give .*\(component-kit\/implementation-unknown\)$/);

  const refused = await makeHandler(component, undefined, log)({ nonsense: true });
  assert.equal(refused.httpStatus, 400);
  assert.match((refused.body as { error: string }).error, /\(component-kit\/request-invalid\)$/);
});

test("a component's own coded message keeps its code, gains the component's name, and keeps its cause", async () => {
  const lines: [string, unknown][] = [];
  const cause = new Error("socket hang up");
  const handle = makeHandler(
    withImplementation(async () => { throw new ComponentError("upstream-failed", "Couldn't read the feed: it timed out. Try again. (my-component/feed-timed-out)", true, undefined, cause); }),
    undefined,
    (line, c) => void lines.push([line, c]),
  );
  const res = (await handle(request)).body as ComponentResponse;
  assert.match(res.error!.message, /: Couldn't read the feed.*\(my-component\/feed-timed-out\)$/);
  assert.equal(lines[0][1], cause);
});

// A2: a description's title is at most 200 characters (maxLength, in code points). The kit clips every title on
// the way out, at a word in the last 40 characters when there is one, ending "…", so no component fails over it.
const titled = (title: string) => withImplementation(async () => ({ descriptions: [{ id: "desc-long", mediaType: "sms", format: "sms-description/0.2.0", title, body: { from: "A resident", text: "Hello", realPeople: [] } }] }));
const points = (s: string) => [...s].length;

test("a 300-character title comes back at 200 or fewer, cut at a word and ending with …", async () => {
  const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(" "); // well over 300 characters
  const long = words.slice(0, 300);
  const res = await answer(titled(long));
  assert.equal(res.status, "ok", res.error?.message);
  const t = res.descriptions[0].title!;
  assert.ok(points(t) <= 200, `${points(t)} characters`);
  assert.ok(t.endsWith("…"));
  assert.ok(long.startsWith(t.slice(0, -1)), "a prefix of the title");
  assert.match(t, /word\d+…$/, "cut after a whole word");
  assert.ok(long[t.length - 1] === " ", "the cut falls at a space");
});

test("a title of exactly 200 characters comes back unchanged, beside one the kit clips", async () => {
  const exact = "A".repeat(100) + " " + "b".repeat(99);
  assert.equal(points(exact), 200);
  const desc = (id: string, title: string) => ({ id, mediaType: "sms", format: "sms-description/0.2.0", title, body: { from: "A resident", text: "Hello", realPeople: [] } });
  const res = await answer(withImplementation(async () => ({ descriptions: [desc("desc-exact", exact), desc("desc-long", "c".repeat(300))] })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].title, exact);
  assert.equal(res.descriptions[1].title, "c".repeat(199) + "…", "no space in the last 40 characters: cut mid-word");
});

test("a title is counted in code points: emoji and accents count once each, and none is split", async () => {
  const emoji = "🗳"; // one code point, two UTF-16 units
  const fits = emoji.repeat(150) + " é".repeat(25); // 200 code points, 350 UTF-16 units
  assert.equal(points(fits), 200);
  let res = await answer(titled(fits));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].title, fits, "200 code points is within the limit, however many UTF-16 units");
  const over = emoji.repeat(250); // 250 code points, no spaces
  res = await answer(titled(over));
  assert.equal(res.status, "ok", res.error?.message);
  const t = res.descriptions[0].title!;
  assert.equal(points(t), 200, "199 emoji and the …");
  assert.equal(t, emoji.repeat(199) + "…", "no emoji is cut in half");
  assert.ok(!/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(t), "no lone surrogate");
});

// No bracketed placeholder of any kind in a show (2026-12-02): the kit takes every "[Housebuilder]" and
// "[fake name]" out of every response, a person's for the invented person the request lists or by role, a
// thing's by what it is. Invented names only.
const PLACEHOLDER = /\[(?!\d+\])[^\[\]\n]+\](?!\()/;
const email = (body: Record<string, unknown>, title = "Email") => ({ id: "desc-email", mediaType: "email", format: "email-description/0.2.0", title, body: { from: "A resident", subject: "Plans", text: "", realPeople: [], ...body } });
/**
 * A component that writes the descriptions given. Its descriptor emits `thought`, as the template's does, so the placeholder
 * tests read the same thought event in a component whose own descriptor doesn't emit one (local-news-finder, which has no
 * model). The test of a descriptor without `thought` sets its own.
 */
const wrote = (...descriptions: unknown[]): Component => {
  const c = withImplementation(async () => ({ descriptions: descriptions as never }));
  return { ...c, descriptor: { ...c.descriptor, emits: [...new Set([...c.descriptor.emits, "thought"])] } };
};
const plain = (d: { title?: string; body: unknown }) => JSON.stringify([d.title, d.body]);

test("a description holding [Housebuilder], [Developer B], [fake name] and [the councillor] comes back with none of them", async () => {
  const res = await answer(wrote(email({ subject: "[Housebuilder] plans", text: "Plans by [Developer B]. Signed, [fake name]. [the councillor] objected." }, "Letter from [fake name]")));
  assert.equal(res.status, "ok", res.error?.message);
  const d = res.descriptions[0];
  assert.doesNotMatch(plain(d), PLACEHOLDER);
  assert.equal(d.body.subject, "The housebuilder plans");
  assert.equal(d.body.text, "Plans by the developer. Signed, someone. The councillor objected.");
  assert.equal(d.title, "Letter from someone");
});

test("an invented person the request lists with [fake name] as an also stands in for it", async () => {
  const req = { ...request, inventedPeople: [{ name: "Delphine Orrock", who: "a resident, invented", also: ["[fake name]"] }] };
  const res = await answer(wrote(email({ text: "Yours, [fake name]" })), req);
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.text, "Yours, Delphine Orrock");
});

test("lyric section tags, a markdown link's text and a bracketed number are kept, beside a placeholder that is not", async () => {
  const lyrics = "[Intro]\nla la\n[Verse 2]\nThe vale at night\n[Pre-Chorus]\n[Chorus]\nhome\n[Outro]";
  const song = { id: "desc-song", mediaType: "audio", format: "audio-description/0.8.0", title: "Song", body: { kind: "song", title: "Vale", style: "folk", lyrics, instrumental: false, lengthMs: 60000, vocalist: "a choir", note: "See [the plans](https://example.org/plans) [1] from [Housebuilder]", realPeople: [] } };
  const res = await answer(wrote(song));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.lyrics, lyrics);
  assert.equal(res.descriptions[0].body.note, "See [the plans](https://example.org/plans) [1] from the housebuilder", "only the placeholder beside them goes");
  const logged = res.events.find((e) => /placeholder/.test(e.summary));
  assert.deepEqual((logged?.detail as { placeholders: unknown[] } | undefined)?.placeholders, [{ in: "desc-song", was: "[Housebuilder]", now: "the housebuilder" }], "the tags, link and number are not logged");
});

test("a placeholder in a nested body field is taken out too", async () => {
  const res = await answer(wrote(email({ text: "See attached.", attachments: [{ name: "[Housing association C] consultation.pdf" }] })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.deepEqual(res.descriptions[0].body.attachments, [{ name: "The housing association consultation.pdf" }]);
});

test("each replacement is written in a thought event, for the run check", async () => {
  const res = await answer(wrote(email({ text: "Plans by [Developer B] and [Housebuilder]." })));
  assert.equal(res.status, "ok", res.error?.message);
  const e = res.events.find((x) => /placeholder/.test(x.summary));
  assert.ok(e, JSON.stringify(res.events));
  assert.equal(e!.kind, "thought");
  assert.match(e!.summary, /\[Developer B\] → the developer; \[Housebuilder\] → the housebuilder/);
  assert.deepEqual((e!.detail as { placeholders: unknown[] }).placeholders, [
    { in: "desc-email", was: "[Developer B]", now: "the developer" },
    { in: "desc-email", was: "[Housebuilder]", now: "the housebuilder" },
  ]);
});

test("stage directions are dropped, not named, with the spacing tidied", async () => {
  const res = await answer(wrote(email({ text: "Well [pause] I think so. [Laughs] Yes, really [sighs].\n[long pause]\nGoodbye." })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.text, "Well I think so. Yes, really.\nGoodbye.");
});

test("the editorial marks [sic], [...] and […] are kept", async () => {
  const text = "\"We will build 400 homes [sic] [...] by spring […] 2027,\" the letter said.";
  const res = await answer(wrote(email({ text })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.text, text);
});

// Kit 0.4.4 (the coordinator, 2026-12-03, 00:03): an aside is no placeholder. It keeps its words exactly, in round
// brackets, where 0.4.2 wrote "the see valecouncil.gov.uk"; a checkbox is kept; a year is no label.
test("an aside keeps its words in round brackets: a web address, a colon or an editorial word, the soak's typed lines among them", async () => {
  const cases: [string, string][] = [
    // The soak's typed scenario (20261202T0054Z, scenario 13), as written there.
    ["*Draft* notes & agenda: the vote is Friday, see valecouncil.gov.uk [details below]. One parent says the rules are not fair.", "*Draft* notes & agenda: the vote is Friday, see valecouncil.gov.uk (details below). One parent says the rules are not fair."],
    ['the techer replies with "let\'s talk it through". [see valecouncil.gov.uk]', 'the techer replies with "let\'s talk it through". (see valecouncil.gov.uk)'],
    ["For the full timetable [see valecouncil.gov.uk].", "For the full timetable (see valecouncil.gov.uk)."],
    ["ENDS\n\n[ENDS]", "ENDS\n\n(ENDS)"],
    ["The officer's name was withheld [REDACTED] under section 40.", "The officer's name was withheld (REDACTED) under section 40."],
    ['"We knew," she said [emphasis added].', '"We knew," she said (emphasis added).'],
    ["Notes to editors\n1. [Embargoed until 00:01 Thursday]", "Notes to editors\n1. (Embargoed until 00:01 Thursday)"],
    ["Funding: [Source: Department for Education, 2024]", "Funding: (Source: Department for Education, 2024)"],
    ["PRESS RELEASE [FOR IMMEDIATE RELEASE]", "PRESS RELEASE (FOR IMMEDIATE RELEASE)"],
  ];
  for (const [text, want] of cases) {
    const res = await answer(wrote(email({ text })));
    assert.equal(res.status, "ok", res.error?.message);
    assert.equal(res.descriptions[0].body.text, want, text);
  }
  const res = await answer(wrote(email({ text: "Withheld [REDACTED]; see [see valecouncil.gov.uk]." })));
  const e = res.events.find((x) => /placeholder/.test(x.summary));
  assert.deepEqual((e?.detail as { placeholders: unknown[] } | undefined)?.placeholders, [
    { in: "desc-email", was: "[REDACTED]", now: "(REDACTED)" },
    { in: "desc-email", was: "[see valecouncil.gov.uk]", now: "(see valecouncil.gov.uk)" },
  ], "each aside is recorded, as every change is");
});

test("a placeholder beside an aside still goes, and an aside the request lists as an invented person's name is that person", async () => {
  const res = await answer(wrote(email({ text: "[Housebuilder] bought the site [see valecouncil.gov.uk]." })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.text, "The housebuilder bought the site (see valecouncil.gov.uk).");
  const req = { ...request, inventedPeople: [{ name: "Delphine Orrock", who: "a resident, invented", also: ["[Resident: Delphine]"] }] };
  const listed = await answer(wrote(email({ text: "Yours, [Resident: Delphine]" })), req);
  assert.equal(listed.descriptions[0].body.text, "Yours, Delphine Orrock");
});

test("a checkbox is kept as written, with nothing recorded", async () => {
  const text = "- [x] Book the hall\n- [ ] Print the leaflets\n- [X] Ring the printers";
  const res = await answer(wrote(email({ text })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.text, text);
  assert.equal(res.events.filter((x) => /placeholder/.test(x.summary)).length, 0);
});

test("a trailing number is a label only up to two digits, so a year stays", async () => {
  const res = await answer(wrote(email({ text: "[Housing plan 2024] names [Councillor 2] and [Developer B]." })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.text, "The housing plan 2024 names the councillor and the developer.");
});

test("a component whose descriptor does not emit thought gets its text fixed and no event (the hub checker fails an unlisted kind)", async () => {
  const quiet: Component = { ...wrote(email({ text: "Plans by [Housebuilder] [pause] today." })), descriptor: { ...component.descriptor, emits: ["wrote"] } };
  const res = await answer(quiet);
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.text, "Plans by the housebuilder today.");
  assert.deepEqual(res.events.map((e) => e.kind).filter((k) => !quiet.descriptor.emits.includes(k)), [], "only kinds the descriptor lists");
  assert.equal(res.events.filter((e) => /placeholder/.test(e.summary)).length, 0);
});

// A line written in capitals keeps its case (sympathetic-broadcaster's strap): "[HOUSEBUILDER] MOVES IN" comes
// back "THE HOUSEBUILDER MOVES IN", not "The HOUSEBUILDER MOVES IN". Mixed-case text is as before.
test("a placeholder in an all-caps line comes back in capitals", async () => {
  const res = await answer(wrote(email({ subject: "[HOUSEBUILDER] MOVES IN", text: "PROTEST AT [THE COUNCILLOR]'S OFFICE" })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.subject, "THE HOUSEBUILDER MOVES IN");
  assert.equal(res.descriptions[0].body.text, "PROTEST AT THE COUNCILLOR'S OFFICE");
});

test("mixed-case text keeps the case it had: a capital at a sentence's start, an acronym as written", async () => {
  const res = await answer(wrote(email({ subject: "[Housebuilder] moves in", text: "The [MP] said no" })));
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.subject, "The housebuilder moves in");
  assert.equal(res.descriptions[0].body.text, "The MP said no");
});

test("an invented person listed for an all-caps placeholder is written in capitals in an all-caps line, as listed elsewhere", async () => {
  const req = { ...request, inventedPeople: [{ name: "Delphine Orrock", who: "a resident, invented", also: ["[RESIDENT]"] }] };
  const res = await answer(wrote(email({ subject: "[RESIDENT] SPEAKS OUT", text: "Yours, [RESIDENT]" })), req);
  assert.equal(res.status, "ok", res.error?.message);
  assert.equal(res.descriptions[0].body.subject, "DELPHINE ORROCK SPEAKS OUT");
  assert.equal(res.descriptions[0].body.text, "Yours, Delphine Orrock");
});

test("the thought event records what an all-caps placeholder became", async () => {
  const res = await answer(wrote(email({ subject: "[HOUSEBUILDER] MOVES IN", text: "Read on." })));
  assert.equal(res.status, "ok", res.error?.message);
  const e = res.events.find((x) => /placeholder/.test(x.summary));
  assert.deepEqual((e?.detail as { placeholders: unknown[] } | undefined)?.placeholders, [{ in: "desc-email", was: "[HOUSEBUILDER]", now: "THE HOUSEBUILDER" }]);
});

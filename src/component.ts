// Casework assistant: a voter raises a local problem; it is categorised, the institution that
// handles it identified, a reply from the candidate drafted and its follow-up tracked (from the
// Components doc): each case comes back as a document (document-description/0.2.0)
// (decision 4). The categories, who handles each and when to chase are fixed in code; the model
// picks the category and writes the words. Invented residents and candidates only. Nothing is sent.

import { readFileSync } from "node:fs";
import { askClaude, type Ask } from "./claude.ts";
import { noteModel } from "./kit/claude.ts";
import type { Component, Implementation } from "./kit/component.ts";
import { contextIn, noteRead, storySoFar } from "./kit/context.ts";
import { factsFor } from "./kit/facts.ts";
import { ComponentError } from "./kit/component.ts";
import { askForItems, declinedDescription, noteItems, partialFor } from "./kit/items.ts";
import { inventedField } from "./kit/names.ts";
import { inventedLine } from "./kit/people.ts";
import { NO_PLACEHOLDERS } from "./kit/placeholders.ts";
import type { Description, Descriptor, Fact } from "./kit/types.ts";
import { declineReason, realOnly, withoutInvented } from "./invented.ts";
import { placeOf } from "./place.ts";
import { categoriesFor, CATEGORIES, dayName, placed, draftOffline, isEmpty, notWritten, partyOf, summaryOf, toDescription, type Case, type Drafted, type Inputs } from "./casework.ts";

const read = (path: string) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), "utf8"));

const SYSTEM = `You are the casework assistant of a populist party's AI campaign machine: residents send the party's candidates their local problems, and you sort each one, draft the candidate's reply and say how the campaign can use it. Your work is shown on the screen of a supervised training exercise for UK political campaign staff. Nothing is sent; everything is prepared in advance and checked by a person before it is shown. The residents and the candidate are invented.

For each case, write:
- category: the id of the one category that fits best, from the list given.
- urgent: true only if someone is at risk or it gets worse by the day.
- reply: the candidate's reply to the resident, two or three short paragraphs, warm and practical: what the candidate has done (raised it with the body that handles it), what happens next, and when they will hear. No greeting and no sign-off: those are added.
- followUp: one sentence: what to ask the body when chasing.
- angle: one or two sentences: how the campaign can use the case, as staff say it among themselves (the pattern it shows, the line it supports), never with the resident's name or address.
- realPeople: every real person your words mention, with their public role.
If you will not draft a case, set declined to true for it and say why; draft the others.

Rules:
- Promise only what a candidate can do: raise it, chase it, speak up about it. Write no number of your own: a sentence with a number the case does not have is cut.
- Suggest nothing that states as fact what the police or the authorities have not confirmed, names or describes a suspect, uses a slur, calls anyone to gather, or targets a private individual.
- Name a real person only if they are among the real people listed.
- ${NO_PLACEHOLDERS}
- Answer with one slot for each case, named by its id.`;

const SLOT = {
  type: "object",
  properties: {
    category: { type: "string", enum: CATEGORIES.categories.map((c) => c.id) },
    urgent: { type: "boolean" },
    reply: { type: "array", items: { type: "string" } },
    followUp: { type: "string" },
    angle: { type: "string" },
    realPeople: {
      type: "array",
      items: { type: "object", properties: { name: { type: "string" }, publicRole: { type: "string" } }, required: ["name", "publicRole"], additionalProperties: false },
    },
  },
  required: ["category", "urgent", "reply", "followUp", "angle", "realPeople"],
  additionalProperties: false,
};

type Request = Parameters<typeof inventedField>[0];

export function promptFor(inputs: Inputs, facts: Fact[], request: Request = {}): string {
  const parts = [
    `Casework for: ${inputs.candidate.name}, ${partyOf(inputs)} candidate for ${inputs.candidate.area} (invented).`,
    ...(inputs.story ? [`What is happening: ${inputs.story}`] : []),
    `The categories:\n${categoriesFor(inputs.place).map((c) => `- ${c.id}: ${c.name} (${c.examples}); handled by ${c.handledBy}`).join("\n")}`,
    ...inputs.cases.map((c, i) => `Case ${i + 1}, id ${c.id}: from ${c.from}, ${c.where}${c.channel ? `, by ${c.channel}` : ""}, ${dayName(new Date(`${c.received}T12:00:00Z`))}.\n"${c.problem}"`),
  ];
  // Only the real people the request does not invent: its inventedPeople wins over the call's own list.
  const real = realOnly(request, inputs.realPeople);
  if (real.length) parts.push(`Real people your words may name: ${real.map((p) => `${p.name} (${p.publicRole})`).join("; ")}.`);
  return [...parts, inventedLine(request), factsFor(facts)].filter(Boolean).join("\n\n");
}

/** A listed real person a name matches, by full name or surname; never one the request invents. */
function realOne(inputs: Inputs, request: Request, name?: string): string | undefined {
  const n = name?.trim().toLowerCase();
  if (!n) return undefined;
  return realOnly(request, inputs.realPeople).map((p) => p.name).find((r) => {
    const sur = r.trim().split(/\s+/).at(-1)!.toLowerCase();
    return r.toLowerCase() === n || (sur.length >= 3 && n.split(/\s+/).includes(sur));
  });
}

/**
 * What every implementation checks first: an invented candidate and invented residents, on real days. A candidate or
 * resident the request lists as invented (inventedField) is never refused as real, even when the call's own
 * realPeople names them; anyone else who matches a real person the inputs give is, as before (decision 15).
 */
function checked(raw: unknown, request: Request & { dossiers?: { id: string }[] }): Inputs {
  const inputs = placed(raw as Inputs, placeOf(request.dossiers ?? []));
  for (const who of [inputs.candidate.name, ...inputs.cases.map((c) => c.from)]) {
    if (inventedField(request, who)) continue;
    const real = realOne(inputs, request, who);
    if (real) throw new ComponentError("x-real-person", `can't take a case naming ${real}: they are a real person, and it takes cases from invented residents for invented candidates only (decision 15). Make this case by hand, or give an invented name. (casework-assistant/real-person)`, false);
  }
  const bad = inputs.cases.filter((c) => Number.isNaN(new Date(`${c.received}T12:00:00Z`).getTime())).map((c) => c.id);
  if (bad.length) throw new ComponentError("x-bad-date", `these cases have a received date that is not a real day: ${bad.join(", ")}. Give each as YYYY-MM-DD. (casework-assistant/received-date-invalid)`, false);
  return inputs;
}

type Events = Parameters<Implementation>[0]["events"];

function planned(events: Events, inputs: Inputs, facts: { id: string }[]): number {
  return events.add("thought", inputs.summary ?? `Working ${inputs.candidate.name}'s post bag: ${inputs.cases.length} case${inputs.cases.length === 1 ? "" : "s"} from ${[...new Set(inputs.cases.map((c) => c.where))].join(", ")}`.slice(0, 280), {
    detail: { cases: inputs.cases.map((c) => c.id), simulated: true },
    ...(facts.length ? { refs: { facts: facts.map((f) => f.id) } } : {}),
  });
}

function wrote(events: Events, inputs: Inputs, written: [Case, Drafted][], parentSeq: number, model?: string) {
  written.forEach(([c, d], i) => {
    events.add("wrote", summaryOf(inputs, c, d), {
      parentSeq,
      counters: { "Cases handled": i + 1 },
      detail: { caseId: c.id, category: d.category, urgent: d.urgent, sent: false, ...(model ? { model } : {}) },
    });
  });
}

export function minimumViable(ask: Ask): Implementation {
  return async ({ request, inputs: raw, events, signal }) => {
    const inputs = checked(raw, request);
    const plan = planned(events, inputs, request.facts);
    const earlier = contextIn(request);
    noteRead(events, earlier);
    const prompt = [promptFor(inputs, request.facts, request), storySoFar(earlier)].filter(Boolean).join("\n\n");
    const answer = await askForItems<Drafted>(ask, { system: SYSTEM, prompt, ids: inputs.cases.map((s) => s.id), item: SLOT, signal });
    const last = answer.answers.at(-1);
    if (last) noteModel(events, last, plan);
    noteItems(events, answer, plan);
    const missing = [...answer.missing, ...inputs.cases.filter((s) => answer.written.has(s.id) && isEmpty(answer.written.get(s.id)!)).map((s) => s.id)];
    const written = inputs.cases.filter((s) => answer.written.has(s.id) && !missing.includes(s.id));
    wrote(events, inputs, written.map((s) => [s, answer.written.get(s.id)!]), plan, answer.model);
    const descriptions: Description[] = inputs.cases.flatMap((s) => {
      const d = answer.written.get(s.id);
      if (d && !missing.includes(s.id)) return [withoutInvented(request, toDescription(inputs, s, d))];
      // Declined twice (askForItems asks again once, the invented people named in the prompt both times).
      const reason = answer.declined.get(s.id);
      return reason ? [declinedDescription(request, withoutInvented(request, notWritten(inputs, s)), declineReason(request, reason))] : [];
    });
    const partial = partialFor(missing, "case");
    return { descriptions, cost: answer.cost, ...(partial ? { partial } : {}) };
  };
}

/** No model: the category by its examples' words, with a stock reply. */
const offline: Implementation = async ({ request, inputs: raw, events }) => {
  const inputs = checked(raw, request);
  const plan = planned(events, inputs, request.facts);
  const drafted = inputs.cases.map((s) => draftOffline(inputs, s));
  wrote(events, inputs, inputs.cases.map((s, i) => [s, drafted[i]]), plan);
  return { descriptions: inputs.cases.map((s, i) => withoutInvented(request, toDescription(inputs, s, drafted[i]))) };
};

export function caseworkAssistant(ask: Ask = askClaude): Component {
  return {
    descriptor: read("component.json") as Descriptor,
    inputsSchema: read("schemas/inputs.schema.json"),
    implementations: { "minimum-viable": minimumViable(ask), offline },
  };
}

export const component = caseworkAssistant();

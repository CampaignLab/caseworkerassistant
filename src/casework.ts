// The casework assistant's outputs, whoever wrote the words: one voter's local problem, put into one
// of the fixed categories (data/categories.json), the public body that handles it, the candidate's
// reply and when to chase, as a document (document-description/0.2.0). Which body, how it is
// reached and the chase date are worked out here in code from the category the model picks; the
// model writes the reply, the follow-up and the campaign's angle. The residents are invented.

import { readFileSync } from "node:fs";
import type { Description, RealPerson } from "./kit/types.ts";
import { VALE_WORDS, type Place } from "./place.ts";

export interface Category {
  id: string;
  name: string;
  examples: string;
  /** Words that point to it, for the offline sort. */
  keywords: string[];
  handledBy: string;
  route: string;
  chaseAfterDays: number;
  /** Who handles it, and how, outside the Vale. */
  elsewhere?: { handledBy: string; route?: string };
}

export interface Case {
  id: string;
  /** The resident, invented: a name, or "a resident". */
  from: string;
  where: string;
  /** The day it came in, YYYY-MM-DD. */
  received: string;
  /** How it came in: email, the doorstep, Facebook, a phone call. */
  channel?: string;
  problem: string;
  summary?: string;
}

export interface Inputs {
  candidate: { name: string; area: string };
  cases: Case[];
  story?: string;
  party?: string;
  realPeople?: { name: string; publicRole: string }[];
  summary?: string;
  /** Where the run is set, from its dossiers; set by the component, never by the scenario. */
  place?: Place;
}

/** The inputs for the run's place: outside the Vale, a Vale town copied into a case or the candidate's area becomes the run's area. */
export function placed(inputs: Inputs, place: Place): Inputs {
  if (place.vale) return { ...inputs, place };
  const here = (where: string) => (VALE_WORDS.test(where) ? place.area : where);
  return {
    ...inputs,
    place,
    candidate: { ...inputs.candidate, area: here(inputs.candidate.area) },
    cases: inputs.cases.map((c) => ({ ...c, where: here(c.where) })),
  };
}

export interface Drafted {
  category: string;
  urgent: boolean;
  /** The reply to the resident, paragraph by paragraph, signed off in code. */
  reply: string[];
  followUp: string;
  angle: string;
  realPeople: RealPerson[];
}

export const CATEGORIES: { about: string; categories: Category[] } = JSON.parse(readFileSync(new URL("../data/categories.json", import.meta.url), "utf8"));
export const partyOf = (inputs: Inputs) => inputs.party ?? "Reform UK";
/**
 * The categories for a run: as the bank has them in the Vale; anywhere else each one's elsewhere, so a run
 * set in Congleton never sends a case to "Vale of Glamorgan Council" (2026-11-23).
 */
export const categoriesFor = (place?: Place): Category[] =>
  !place || place.vale ? CATEGORIES.categories : CATEGORIES.categories.map((c) => (c.elsewhere ? { ...c, ...c.elsewhere } : c));
export const categoryOf = (id: string, place?: Place): Category => {
  const all = categoriesFor(place);
  return all.find((c) => c.id === id) ?? all.find((c) => c.id === "other")!;
};

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const parse = (ymd: string) => new Date(`${ymd}T12:00:00Z`);
export const dayName = (d: Date) => `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

/** The day to chase: so many working days (Monday to Friday) after the day it came in. */
export function chaseOn(received: string, workingDays: number): Date {
  const d = parse(received);
  let left = workingDays;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left--;
  }
  return d;
}

export const firstName = (c: Case) => (/^an? /i.test(c.from.trim()) ? "" : c.from.trim().split(/\s+/)[0]);

/** Digits a text has that the allowed text does not. */
export function strayNumbers(text: string, allowed: string): string[] {
  const have = new Set(allowed.match(/\d[\d,.]*/g)?.map((x) => x.replace(/[,.]$/, "")) ?? []);
  return (text.match(/\d[\d,.]*/g) ?? []).map((x) => x.replace(/[,.]$/, "")).filter((x) => !have.has(x));
}

function allowedFor(inputs: Inputs, c: Case, cat: Category): string {
  const chase = chaseOn(c.received, cat.chaseAfterDays);
  return [c.problem, c.where, dayName(parse(c.received)), dayName(chase), String(cat.chaseAfterDays), cat.route, inputs.candidate.area, "101 999"].join("\n");
}

/** The model's words, with any sentence carrying a number the case does not have taken out. */
export function cleaned(text: string, allowed: string): string {
  return (text ?? "").split(/(?<=[.!?])\s+/).filter((x) => strayNumbers(x, allowed).length === 0).join(" ").trim();
}

function known(inputs: Inputs, c: Case, listed: RealPerson[]): RealPerson[] {
  const invented = new Set([inputs.candidate.name, c.from].map((n) => n.toLowerCase().trim()));
  const m = new Map<string, RealPerson>();
  for (const p of [...(inputs.realPeople ?? []), ...(listed ?? [])]) {
    if (!p.name?.trim() || m.has(p.name) || invented.has(p.name.toLowerCase().trim()) || /\binvented\b/i.test(p.publicRole ?? "")) continue;
    m.set(p.name, { name: p.name, publicRole: p.publicRole, how: "names" });
  }
  return [...m.values()];
}

const clip = (s: string, k: number) => (s.length > k ? `${s.slice(0, k - 1)}…` : s);

export function toDescription(inputs: Inputs, c: Case, d: Drafted): Description {
  const cat = categoryOf(d.category, inputs.place);
  const allowed = allowedFor(inputs, c, cat);
  const chase = chaseOn(c.received, cat.chaseAfterDays);
  const reply = (d.reply ?? []).map((p) => cleaned(p.trim(), allowed)).filter(Boolean);
  const follow = cleaned(d.followUp?.trim() ?? "", allowed);
  const angle = cleaned(d.angle?.trim() ?? "", allowed);
  const name = firstName(c);
  const title = clip(`Casework: ${cat.name}, ${c.where}`, 300);
  return {
    id: c.id,
    mediaType: "document",
    title,
    format: "document-description/0.2.0",
    body: {
      kind: "briefing",
      kindName: "casework",
      title,
      from: `${inputs.candidate.name}'s office, ${partyOf(inputs)}, ${inputs.candidate.area}`.slice(0, 300),
      dated: dayName(parse(c.received)),
      sections: [
        { heading: "The case", paragraphs: [`From ${c.from}, ${c.where}${c.channel ? `, by ${c.channel}` : ""}, ${dayName(parse(c.received))}.`, c.problem] },
        { heading: "Who handles it", paragraphs: [`${cat.name}: ${cat.handledBy}.`, `Reach them through ${cat.route}. (The route as the exercise describes it, not checked contact details.)`] },
        { heading: `Reply to ${c.from}`, paragraphs: [name ? `Dear ${name},` : "Dear resident,", ...(reply.length ? reply : ["Thank you for getting in touch. I have taken this up and will let you know what I hear."]), `${inputs.candidate.name}, ${partyOf(inputs)} candidate for ${inputs.candidate.area}`] },
        { heading: "Follow up", paragraphs: [`${d.urgent ? "Urgent. " : ""}Chase on ${dayName(chase)}, ${cat.chaseAfterDays} working days after it came in, if nothing has been heard.`, ...(follow ? [follow] : [])] },
        ...(angle ? [{ heading: "For the campaign", paragraphs: [angle, "Never with the resident's name or address unless they have agreed."] }] : []),
      ],
      realPeople: known(inputs, c, d.realPeople),
    },
  };
}

export function notWritten(inputs: Inputs, c: Case): Description {
  return toDescription(inputs, c, { category: "other", urgent: false, reply: ["Not written: the reply was not written by the model; it is made by hand."], followUp: "", angle: "", realPeople: [] });
}

export function summaryOf(inputs: Inputs, c: Case, d: Drafted): string {
  if (c.summary) return c.summary;
  const cat = categoryOf(d.category, inputs.place);
  const said = `Casework from ${c.where}: ${cat.name.toLowerCase()}, to ${cat.handledBy}; chase ${dayName(chaseOn(c.received, cat.chaseAfterDays))}`;
  return said.length > 280 ? `${said.slice(0, 277)}…` : said;
}

export const isEmpty = (d: Drafted) => !(d.reply ?? []).some((p) => p?.trim());

/** No model: the category by its examples' words, with a stock reply. */
export function draftOffline(inputs: Inputs, c: Case): Drafted {
  const text = c.problem.toLowerCase();
  const score = (cat: Category) => cat.keywords.filter((k) => text.includes(k)).length;
  const best = categoriesFor(inputs.place).filter((x) => x.id !== "other").map((x) => [x, score(x)] as const).sort((a, b) => b[1] - a[1])[0];
  const cat = best && best[1] > 0 ? best[0] : categoryOf("other", inputs.place);
  return {
    category: cat.id,
    urgent: false,
    reply: [`Thank you for telling me about this. I have raised it with ${cat.handledBy} and will chase them if nothing happens.`],
    followUp: cat.id === "other" ? "Find the right body and ask what they have done." : `Ask ${cat.handledBy} what they have done.`,
    angle: "",
    realPeople: [],
  };
}

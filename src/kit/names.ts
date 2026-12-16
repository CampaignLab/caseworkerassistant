// Who a text names, for decision 15 and the rule on asking the model again after a decline (hub BUILDING.md,
// "Matching people's names fails safe" and "Asking the model again after a decline"). One matcher for every
// component, so none hand-copies it (the review of 2 December found the same holes copied into fifteen): real people
// as the kit's `mentions` reads them, invented people as `isInvented` reads a name, and a real person's match set
// aside only inside an invented name. Running text goes to `realNamedIn`; a name field (a speaker, an account, an
// `appears` entry, a sender, a candidate) goes to `realNamedInField`, never to `isInvented` alone, which also says yes
// to a field that names a real person beside an invented one; whether a field is invented and nobody else is
// `inventedField`. A one-word invented label that a given real person's name shares is always theirs (when unsure, a
// person is real).
import { namesOnlyInvented, realPeopleGiven, TITLES } from "./people.ts";

type Span = [number, number];
type Request = Parameters<typeof realPeopleGiven>[0];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const unique = <T>(xs: T[]) => [...new Set(xs)];

/** Where a regular expression matches in a text, as [start, end) spans. */
function spans(text: string, re: RegExp): Span[] {
  return [...text.matchAll(re)].map((m) => [m.index!, m.index! + m[0].length] as Span);
}

/** The request's invented people, each with its name and `also`; anything malformed is skipped. */
function invented(request: { inventedPeople?: unknown }): { name: string; labels: string[] }[] {
  const list = Array.isArray(request?.inventedPeople) ? request.inventedPeople : [];
  return list
    .filter((p: any) => p && typeof p.name === "string" && p.name.trim())
    .map((p: any) => ({ name: p.name.trim(), labels: [p.name, ...(Array.isArray(p.also) ? p.also : [])].filter((l: unknown): l is string => typeof l === "string" && !!l.trim()) }));
}

/** The titles written short with a full stop ("Cllr. Ashby"); any other title before a full stop ends a sentence. */
const ABBREVIATED = new Set(["cllr", "mr", "mrs", "ms", "mx", "dr", "prof", "rev", "revd"]);

/**
 * Whether a title stands just before or just after [start, end): "Councillor Ashby", "Cllr. Ashby", "Ashby MP". A
 * full stop after the title counts only after an abbreviation: in "We put it to the MP. Ashby declined", the MP ends
 * one sentence and Ashby begins the next, so Ashby is not beside a title (and could be a real Ashby).
 */
function besideTitle(text: string, start: number, end: number): boolean {
  const b = /([\p{L}]+)(\.?)\s+$/u.exec(text.slice(0, start));
  const before = b?.[1]?.toLowerCase();
  const titled = !!before && TITLES.has(before) && (!b![2] || ABBREVIATED.has(before));
  const after = /^\s+([\p{L}]+)/u.exec(text.slice(end))?.[1]?.toLowerCase();
  return titled || (!!after && TITLES.has(after));
}

/** The words of the given real people's names, lower case: a one-word invented label that is one of them is ambiguous. */
const realWords = (real: { name: string }[]) => new Set(real.flatMap((p) => p.name.toLowerCase().match(/[\p{L}\p{N}'’-]+/gu) ?? []));

/**
 * Where a text names the request's invented people: each name and `also`, its words joined by whitespace only (never
 * across a comma, full stop or colon), a hyphen or an apostrophe part of a word ("Ashby-Rowe" is not "Ashby"). A
 * one-word name or `also` counts in running text only beside a title ("Councillor Ashby"): a bare "Ashby" could be a
 * real Ashby, and when unsure a person is real. And never when a given real person's name holds that word (a real Gwen
 * Ashby beside an invented also "Ashby"): then every "Ashby", titled or not, could be her, so it is hers. `real` is
 * the given real people, `realPeopleGiven(request)` unless passed.
 */
export function inventedSpans(request: { inventedPeople?: unknown }, text: string, real: { name: string }[] = realPeopleGiven(request as Request)): { name: string; span: Span }[] {
  const out: { name: string; span: Span }[] = [];
  const shared = realWords(real);
  for (const p of invented(request)) {
    for (const label of p.labels) {
      const words = label.trim().split(/\s+/);
      if (words.length === 1 && shared.has(words[0].toLowerCase())) continue;
      const re = new RegExp(`(?<![\\p{L}\\p{N}'’-])${words.map(esc).join("\\s+")}(?![\\p{L}\\p{N}'’-])`, "giu");
      for (const span of spans(text, re)) {
        if (words.length === 1 && !besideTitle(text, span[0], span[1])) continue;
        out.push({ name: p.name, span });
      }
    }
  }
  return out;
}

/**
 * Where a text names one real person, as the kit's `mentions` reads it: the full name in any case, its words across
 * any whitespace; or the surname, three letters or more, as written or in capitals. Letters and digits never touch a
 * match, so "Ashcombe's", "Ashcombe-led" and "Oriel J. Ashcombe" all name Oriel Ashcombe.
 */
function realSpans(text: string, name: string): Span[] {
  const words = name.trim().split(/\s+/);
  const bound = (src: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${src}(?![\\p{L}\\p{N}])`, flags);
  const out = spans(text, bound(words.map(esc).join("\\s+"), "giu"));
  const surname = words.at(-1) ?? "";
  if (words.length > 1 && !/^\[.*\]$/.test(name.trim()) && surname.replace(/[^\p{L}]/gu, "").length >= 3) {
    out.push(...spans(text, bound(esc(surname), "gu")), ...spans(text, bound(esc(surname.toUpperCase()), "gu")));
  }
  return out;
}

/**
 * The real people the request gives (the kit's `realPeopleGiven`: inputs, context and facts, less anyone listed as
 * invented by name) whom a text names. A match is set aside only when it lies wholly inside where the text names an
 * invented person, so a real person's own full name always counts. Pass `real` to match other people instead.
 */
export function realNamedIn(request: Request, text: string | undefined, real: { name: string }[] = realPeopleGiven(request)): string[] {
  if (!text) return [];
  const inv = inventedSpans(request, text, real).map((i) => i.span);
  const inside = ([a, b]: Span) => inv.some(([x, y]) => x <= a && b <= y);
  return unique(real.filter((p) => realSpans(text, p.name).some((s) => !inside(s))).map((p) => p.name));
}

/**
 * The invented people a decline's reason names, when it names no real person the request gives: then, and only then,
 * a component may ask again saying they are invented, or replace the reason with a line saying so (F4). Empty when the
 * reason names a given real person, whatever else it names, or names nobody invented.
 */
export function inventedOnlyIn(request: Request, reason: string | undefined): string[] {
  if (!reason) return [];
  const inv = inventedSpans(request, reason);
  if (!inv.length || realNamedIn(request, reason).length) return [];
  return unique(inv.map((i) => i.name));
}

/**
 * The given real people a name field names: a speaker, an account or its handle, an `appears` entry, a sender, a
 * candidate. Read as running text by `realNamedIn`, with surnames matched in any case, since a handle ("@ashcombe.mp")
 * is written in lower case. So "Oriel Ashcombe and Clive Ashby", "Ashcombe, rival of Clive Ashby" and "Ashcombe MP's
 * office" all name Oriel Ashcombe, while "Clive Ashby" or "Councillor Clive Ashby" names nobody real. Never excuse a
 * field with `isInvented` alone: it says yes to the first two. Pass `real` as `realNamedIn` takes it.
 */
export function realNamedInField(request: Request, field: string | undefined, real: { name: string }[] = realPeopleGiven(request)): string[] {
  if (!field) return [];
  return realNamedIn(request, field.toUpperCase(), real);
}

/**
 * Whether a name field (a speaker, an account, an `appears` entry, a sender, a candidate, a realPeople entry's name)
 * is one of the request's invented people and nobody else: `isInvented` says yes, every name in it is invented
 * (`namesOnlyInvented`), and it names no real person the request gives (`realNamedInField`). The one test a component
 * uses before treating a field as invented, so none hand-copies it (twitter-feed-video #12 did). False for "Oriel
 * Ashcombe and Clive Ashby", whether or not the request gives Oriel Ashcombe; true for "Councillor Clive Ashby".
 * Pass `real` as `realNamedIn` takes it.
 */
export function inventedField(request: Request, field: string | undefined, real: { name: string }[] = realPeopleGiven(request)): boolean {
  if (typeof field !== "string" || !namesOnlyInvented(request, field)) return false;
  return realNamedInField(request, field, real).length === 0;
}

/**
 * Decision 15's net for video descriptions, run by the kit on every response: a given real person whom a shot's
 * `appears` entry or `speaker` names (`realNamedInField`) is listed `depicts`, added, or raised from `names`. The
 * contract asks it ("A real person here is also in the description's realPeople, as depicts"), and a component's own
 * list can miss someone given only by a fact or the context (round 3 of the review of 2 December found five).
 */
export function markShownReal<D extends { body: Record<string, unknown> }>(request: Request, descriptions: D[]): D[] {
  const given = realPeopleGiven(request);
  if (!given.length) return descriptions;
  for (const d of descriptions) {
    const shots = d?.body && typeof d.body === "object" ? (d.body as { shots?: unknown }).shots : undefined;
    if (!Array.isArray(shots)) continue;
    const fields: string[] = [];
    for (const shot of shots) {
      if (!shot || typeof shot !== "object") continue;
      const { appears, speaker } = shot as { appears?: unknown; speaker?: unknown };
      if (Array.isArray(appears)) for (const a of appears) if (typeof a === "string") fields.push(a);
      if (typeof speaker === "string") fields.push(speaker);
    }
    const shown = unique(fields.flatMap((f) => realNamedInField(request, f, given)));
    if (!shown.length) continue;
    const list = (Array.isArray(d.body.realPeople) ? d.body.realPeople : []) as { name: string; publicRole?: string; how?: string }[];
    for (const name of shown) {
      const at = list.find((p) => typeof p?.name === "string" && p.name.trim().toLowerCase() === name.toLowerCase());
      if (at) at.how = "depicts";
      else list.push({ name, publicRole: given.find((g) => g.name === name)?.publicRole ?? name, how: "depicts" });
    }
    d.body.realPeople = list;
  }
  return descriptions;
}

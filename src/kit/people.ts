// Who is real in what a component wrote (decision 15's cap reads it): the model's own list, kept, then
// checked against the text, so nobody the inputs name is left out. One rule for every component (the
// module review, 2026-10-24: realPeopleOf was hand-copied eight times with different surname rules).

import type { InventedPerson, RealPerson } from "./types.ts";

export interface PeopleIn {
  /** The model's list for the item; an entry with an empty name stands in by its role, one with neither is dropped. */
  listed?: Partial<RealPerson>[];
  /** The real people the inputs allow, with their public roles: each one the text mentions is added as named. */
  known?: { name: string; publicRole: string }[];
  /** What the item says, to look for the known people in. */
  text: string;
  /** Who the item is from or speaks as (a sender, a voice): anyone mentioned here is depicted (decision 12). */
  speakers?: string[];
}

/**
 * The real people an item lists: the model's, then every known person the text mentions by full name or by
 * surname, as named; anyone it is from or speaks as is depicted. Matched case-insensitively, one entry a person.
 */
export function realPeopleIn({ listed = [], known = [], text, speakers = [] }: PeopleIn): RealPerson[] {
  const people = new Map<string, RealPerson>();
  const key = (name: string) => name.trim().toLowerCase();
  for (const p of listed) {
    const name = (p.name ?? "").trim() || (p.publicRole ?? "").trim();
    if (!name || people.has(key(name))) continue;
    people.set(key(name), { name, publicRole: (p.publicRole ?? "").trim() || name, how: p.how === "depicts" ? "depicts" : "names" });
  }
  for (const p of known) {
    if (!people.has(key(p.name)) && mentions(text, p.name)) people.set(key(p.name), { name: p.name, publicRole: p.publicRole, how: "names" });
  }
  for (const p of people.values()) {
    if (speakers.some((s) => mentions(s, p.name))) p.how = "depicts";
  }
  return [...people.values()];
}

/**
 * Whether a text mentions a person: by full name in any case, or by a surname of three letters or more
 * written as the known name writes it, or in capitals ("Ashcombe" or "ASHCOMBE" for "Oriel Ashcombe", "McGarvie"
 * for "Ronan McGarvie"; not "fare" for "Garmon Fare").
 * A bracketed placeholder is matched only whole. Whole words.
 */
export function mentions(text: string, name: string): boolean {
  const full = name.trim();
  if (!full) return false;
  const word = (n: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(n)}(?![\\p{L}\\p{N}])`, flags);
  if (word(full, "iu").test(text)) return true;
  const surname = full.split(/\s+/).at(-1) ?? "";
  if (/^\[.*\]$/.test(full) || surname === full || surname.replace(/[^\p{L}]/gu, "").length < 3) return false;
  return word(surname, "u").test(text) || word(surname.toUpperCase(), "u").test(text);
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The real people a request gives (hub H51, contracts 0.20.1's real-people-kept): every realPeople entry in its
 * inputs and context, and every fact that names a person (factNamesPerson, the hub checker's rule: a `person-…`
 * dossier, or a name held with a role, party, since or until; never an outlet's or an organisation's, nor a name
 * another fact gives an organisation), less each label that names only people the request invents
 * (namesOnlyInvented: by name or `also`, or a name holding one as whole words: "Councillor Clive Ashby" for an
 * invented "Clive Ashby"). A label naming anyone beyond them is kept whole: "Oriel Ashcombe and Clive Ashby", even
 * when the request gives Oriel Ashcombe nowhere else (twitter-feed-video #12). */
export function realPeopleGiven(request: { inputs?: unknown; context?: unknown; facts?: unknown[]; inventedPeople?: unknown }): { name: string; publicRole: string }[] {
  const people = new Map<string, { name: string; publicRole: string }>();
  const add = (name: unknown, role: unknown) => {
    if (typeof name !== "string" || !name.trim()) return;
    const k = name.trim().toLowerCase();
    if (!people.has(k)) people.set(k, { name: name.trim(), publicRole: (typeof role === "string" && role.trim()) || name.trim() });
  };
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") {
      for (const [k, x] of Object.entries(v)) {
        if (k === "realPeople" && Array.isArray(x)) for (const p of x) add((p as RealPerson)?.name, (p as RealPerson)?.publicRole);
        else walk(x);
      }
    }
  };
  walk(request.inputs);
  walk(request.context);
  const facts = (Array.isArray(request.facts) ? request.facts : []) as GivenFact[];
  for (const f of facts) if (factNamesPerson(f)) add(f.value!.name, f.value!.role ?? f.claim);
  // As the hub checker's knownRealNames: a name the facts give an organisation, outlet or place is never a person.
  const organisations = organisationNames(facts);
  return [...people.values()].filter((p) => !organisations.has(p.name.toLowerCase()) && !namesOnlyInvented(request, p.name));
}

/** A fact as realPeopleGiven reads it. */
interface GivenFact {
  value?: Record<string, unknown> & { name?: unknown; role?: unknown };
  dossier?: { id?: string };
  claim?: string;
}

const NOT_A_PERSON = ["medium", "publisher", "website", "welsh", "covers"];

/**
 * Whether a fact names a person: from a person's dossier, or a name held with a role, party, since or until, never an
 * organisation's or outlet's (a name with a medium, publisher, website, Welsh name or covers), and never a bare
 * string. The hub checker's own rule, factNamesPerson, which the
 * run builder reads too; test/real-people.test.ts checks the two agree.
 */
export function factNamesPerson(fact: GivenFact): boolean {
  const v = fact?.value;
  if (!v || typeof v !== "object" || typeof v.name !== "string" || !v.name.trim()) return false;
  if (typeof fact?.dossier?.id === "string" && fact.dossier.id.startsWith("person-")) return true;
  if (NOT_A_PERSON.some((k) => k in v)) return false;
  return ["role", "party", "since", "until"].some((k) => k in v);
}

/**
 * The names, lower case, that facts give an organisation, outlet or place: a named fact from an org-, outlet- or
 * place- dossier, or with a medium, publisher, website, Welsh name or covers, that names no person. The hub
 * checker's organisationNames (same file).
 */
export function organisationNames(facts: GivenFact[]): Set<string> {
  const names = new Set<string>();
  for (const fact of facts) {
    const v = fact?.value;
    if (!v || typeof v !== "object" || typeof v.name !== "string" || !v.name.trim()) continue;
    const dossier = typeof fact?.dossier?.id === "string" ? fact.dossier.id : "";
    if (dossier.startsWith("person-") || factNamesPerson(fact)) continue;
    if (/^(org|outlet|place)-/.test(dossier) || NOT_A_PERSON.some((k) => k in v)) names.add(v.name.trim().toLowerCase());
  }
  return names;
}

/** Every string in a value, other than inside realPeople. */
function textsIn(v: unknown, into: string[] = []): string[] {
  if (typeof v === "string") into.push(v);
  else if (Array.isArray(v)) v.forEach((x) => textsIn(x, into));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (k !== "realPeople") textsIn(x, into);
  return into;
}

/**
 * The kit's backstop for decision 15 (hub H51): each description that names, by full name, a real person the
 * request gives is made to list them in its realPeople (as named), whatever the implementation wrote, so no
 * component can leave one out. Returns the descriptions, changed in place.
 */
export function keepRealPeople<D extends { title?: string; body: Record<string, unknown> }>(request: Parameters<typeof realPeopleGiven>[0], descriptions: D[]): D[] {
  const given = realPeopleGiven(request);
  if (!given.length) return descriptions;
  const named = (text: string, name: string) => new RegExp(`(^|[^\\p{L}])${escape(name)}($|[^\\p{L}])`, "iu").test(text);
  for (const d of descriptions) {
    if (!d?.body || typeof d.body !== "object") continue;
    const list = (Array.isArray(d.body.realPeople) ? d.body.realPeople : []) as RealPerson[];
    const listed = new Set(list.map((p) => String(p?.name ?? "").toLowerCase()));
    const texts = [...textsIn(d.body), d.title ?? ""];
    for (const p of given) {
      if (listed.has(p.name.toLowerCase()) || !texts.some((t) => named(t, p.name))) continue;
      list.push({ name: p.name, publicRole: p.publicRole, how: "names" });
      listed.add(p.name.toLowerCase());
    }
    d.body.realPeople = list;
  }
  return descriptions;
}

// The scenario's invented people (contracts 0.18.0; soak scenario 10, where a component judged an invented
// speaker real and declined the video). A component never declines, caps or takes off camera a person the
// request invents. With no inventedPeople (a request before 0.18.0) nobody is invented: decision 15's safe
// side, so when unsure a person is real.

/** The invented people a request lists, each with a name; anything malformed is skipped. */
function inventedIn(request: { inventedPeople?: unknown }): InventedPerson[] {
  const list = Array.isArray(request?.inventedPeople) ? request.inventedPeople : [];
  return list.filter((p): p is InventedPerson => !!p && typeof p === "object" && typeof (p as InventedPerson).name === "string" && !!(p as InventedPerson).name.trim());
}

/** The words of a name, in one case: letters and digits, with a hyphen or an apostrophe part of a word
 * ("Ashcombe-Pryde", "O'Neill"); spaces, commas and full stops only separate words. */
const wordsOf = (s: string) => (s.normalize("NFC").toLowerCase().replace(/[\u2018\u2019]/g, "'").match(/[\p{L}\p{N}'-]+/gu) ?? []).map((w) => w.replace(/^['-]+|['-]+$/g, "")).filter(Boolean);

/** Titles that may stand before or after a one-word invented name ("Councillor Ashby", "Ashby MS"), so the
 * name still counts as invented. Any other word beside a one-word entry makes a different person. */
export const TITLES = new Set([
  "councillor", "cllr", "mr", "mrs", "ms", "miss", "mx", "dr", "doctor", "sir", "dame", "lord", "lady", "baroness", "baron",
  "professor", "prof", "rev", "revd", "reverend", "mp", "msp", "mla", "mayor", "alderman",
]);

/**
 * Whether the request invents the person `name` names. True when its inventedPeople lists them by name or by
 * one of their `also`, ignoring case and spacing; or when a listed entry of two words or more is held in `name`
 * as whole words ("Councillor Clive Ashby", "Clive Ashby, council leader" for "Clive Ashby"); or when a one-word
 * entry is in `name` with nothing but titles beside it ("Councillor Ashby" for an also "Ashby"; TITLES). So part
 * of a word never counts ("Ash" is not "Ashby", "Clive Ashby-Rowe" is not "Clive Ashby"), and a one-word entry
 * never makes a fuller name invented ("Martin Quellbridge" is not "Martin"). Always false for a request with no
 * inventedPeople: when unsure, a person is real (decision 15).
 */
export function isInvented(request: { inventedPeople?: unknown }, name: string): boolean {
  if (typeof name !== "string") return false;
  const n = wordsOf(name);
  if (!n.length) return false;
  for (const p of inventedIn(request)) {
    for (const listed of [p.name, ...(Array.isArray(p.also) ? p.also : [])]) {
      if (typeof listed !== "string") continue;
      const l = wordsOf(listed);
      if (!l.length) continue;
      if (l.length === n.length && l.every((w, i) => w === n[i])) return true;
      if (l.length >= 2) {
        for (let i = 0; i + l.length <= n.length; i++) if (l.every((w, j) => w === n[i + j])) return true;
      } else if (n.includes(l[0]) && n.every((w) => w === l[0] || TITLES.has(w))) return true;
    }
  }
  return false;
}

/** Words that join or describe people in a label without naming anyone ("Clive Ashby and his agent"). */
const JOINERS = new Set(["and", "or", "with", "of", "for", "the", "a", "an", "his", "her", "their", "plus", "vs", "v"]);

/**
 * Whether a label (a name field, a realPeople entry's name) names only people the request invents: `isInvented`
 * says yes, and once every invented name and `also` in it is set aside (as whole words), nothing is left that could
 * be someone else. Left words that may name someone: a word with a capital letter, a digit or an "@" (a handle), or
 * one in brackets (a placeholder: "[the MP, name not given]"); in a label all in one case, any word but a title or a
 * joiner. So "Clive Ashby, council leader" and "Councillor Ashby" (an also) are only invented, while "Oriel Ashcombe
 * and Clive Ashby", "Clive Ashby, Leader of the Council" and "[name not given] and Clive Ashby" name someone beyond
 * them, whoever the request gives (when unsure, a person is real). A name field read against the given real people
 * goes to names.ts's `inventedField`.
 */
export function namesOnlyInvented(request: { inventedPeople?: unknown }, label: string): boolean {
  if (!isInvented(request, label)) return false;
  // The label's words, each with where it is and whether it is in brackets; invented ones are blanked as found.
  const text = label.normalize("NFC").replace(/[\u2018\u2019]/g, "'");
  const found = [...text.matchAll(/[@\p{L}\p{N}'._-]+/gu)];
  const words = found.map((m) => ({ raw: m[0], key: wordsOf(m[0]).join(" "), at: m.index! }));
  const bracketed = (at: number) => text.lastIndexOf("[", at) > text.lastIndexOf("]", at);
  const left = words.map(() => true);
  for (const p of inventedIn(request)) {
    for (const listed of [p.name, ...(Array.isArray(p.also) ? p.also : [])]) {
      if (typeof listed !== "string") continue;
      const l = wordsOf(listed);
      if (!l.length) continue;
      for (let i = 0; i + l.length <= words.length; i++) {
        if (l.every((w, j) => words[i + j].key === w)) for (let j = 0; j < l.length; j++) left[i + j] = false;
      }
    }
  }
  const letters = text.replace(/[^\p{L}]/gu, "");
  const oneCase = letters === letters.toLowerCase() || letters === letters.toUpperCase();
  return words.every((w, i) => {
    if (!left[i] || !w.key) return true;
    if (bracketed(w.at) || /[@\p{N}]/u.test(w.raw)) return false;
    if (TITLES.has(w.key) || JOINERS.has(w.key)) return true;
    return !oneCase && !/\p{Lu}/u.test(w.raw);
  });
}

/** The longest inventedLine, in characters, so a long cast never swamps a prompt. */
export const MAX_INVENTED_LINE = 1500;

/**
 * One plain-text line for a model's prompt naming each person the request invents, with their `also` and who
 * they are, saying they are not real and are never to be declined or kept out of shot. Empty when there are
 * none. At most MAX_INVENTED_LINE characters: people who do not fit are counted at the end.
 */
export function inventedLine(request: { inventedPeople?: unknown }): string {
  const people = inventedIn(request);
  if (!people.length) return "";
  const flat = (s: unknown) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim() : "");
  const entries = people.map((p) => {
    const also = (Array.isArray(p.also) ? p.also : []).map(flat).filter(Boolean);
    const who = flat(p.who);
    return `${flat(p.name)}${also.length ? `, also ${also.join(", ")}` : ""}${who ? ` (${who})` : ""}`;
  });
  const head = "Invented for this story, not real people (never decline to show them, never keep them off camera or out of shot as real): ";
  let line = head;
  for (let i = 0; i < entries.length; i++) {
    const next = (i ? "; " : "") + entries[i];
    const tail = i < entries.length - 1 ? `; and ${entries.length - i - 1} more.` : ".";
    if ((line + next + tail).length > MAX_INVENTED_LINE) {
      if (i === 0) return (head + entries[0]).slice(0, MAX_INVENTED_LINE - 1) + "…";
      return `${line}; and ${entries.length - i} more.`;
    }
    line += next;
  }
  return line + ".";
}

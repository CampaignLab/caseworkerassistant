// No bracketed placeholder of any kind in a show (2026-12-02): "[Housebuilder] and any other bracketed
// thing becomes an invented name that fits the place: an invented company, never a real one." The names come
// from the script (author 2.6.0, D1); this is the backstop, run by the kit on every response, so a model that
// copies "[Housebuilder]" or writes "[fake name]" never puts a placeholder on screen. It never invents a name
// itself, since a name made up in code could be a real firm's or a real person's: it uses the invented person
// the request lists for the placeholder, and otherwise describes the thing or person by what it is.

import type { Events } from "./events.ts";

/** The prompt rule every component puts in its system prompt, so the model writes no placeholder at all. */
export const NO_PLACEHOLDERS =
  "Never write anything in square brackets as a placeholder, for a person or for a thing: no [Housebuilder], no [fake name], no [the councillor]. " +
  "Name a person or a thing only as the request names it. Describe one the request does not name by what it is (\"the housebuilder\", \"a councillor\"). " +
  "A song's section tags ([Verse], [Chorus]) are not placeholders.";

/** Song section tags an audio description writes, with or without a number: kept as written. */
const LYRIC_TAG = /^(intro|verse|pre-chorus|chorus|post-chorus|bridge|hook|breakdown|instrumental|interlude|outro)(\s*\d+)?$/i;

/** Editorial marks a quoted text uses, kept as written: [sic], [...] and […]. */
const EDITORIAL = /^(sic|\.\.\.|…)$/i;

/** A checkbox in a list, kept as written: "[ ]", "[x]", "[X]" (kit 0.4.4). */
const CHECKBOX = /^\s*[xX✓✔]?\s*$/;

/** The words an aside opens with: an editor's or a press office's note, not a thing or a person (kit 0.4.4). */
const ASIDE_OPENER = /^(see|details|emphasis|edited|updated|embargoed|ends|redacted|for immediate release)\b/i;

/** A web address or a domain ("valecouncil.gov.uk", "www.example.org", "https://…"). */
const WEB_ADDRESS = /https?:\/\/|www\.|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/i;

/**
 * Whether a bracketed run is an aside, not a placeholder (the coordinator, 2026-12-03, 00:03): it holds a colon
 * ("[Source: Department for Education, 2024]") or a web address ("[see valecouncil.gov.uk]"), or opens with an
 * editorial word ("[ENDS]", "[REDACTED]", "[emphasis added]", "[Embargoed until 00:01 Thursday]", "[details below]",
 * "[FOR IMMEDIATE RELEASE]"). It stands for nothing, so nothing stands in for it: it keeps its words exactly, in round
 * brackets, where describing it would have written "the see valecouncil.gov.uk".
 */
export function isAside(inner: string): boolean {
  const t = inner.trim();
  return t.includes(":") || WEB_ADDRESS.test(t) || ASIDE_OPENER.test(t);
}

/**
 * Stage directions, dropped and never named (the lead's review of #15; the shared list the author and the run
 * builder use): "the pause" read aloud would be worse than nothing. Matched as the whole bracket, in any case.
 */
export const STAGE_DIRECTIONS = new Set([
  "pause", "long pause", "short pause", "beat", "laughs", "laughing", "laughter", "chuckles", "sighs", "sigh", "whispers",
  "whispering", "coughs", "clears throat", "gasps", "sniffs", "applause", "cheering", "cheers", "music", "silence",
  "crosstalk", "inaudible", "static", "ringing", "phone rings", "dial tone",
]);

/** Marks where a stage direction was, until the spacing around it is tidied. */
const DROPPED = "\u0000";

/** A bracketed run of text: no brackets or line breaks inside, at most 80 characters. */
const BRACKETED = /\[([^\[\]\n]{1,80})\]/g;

/** A request's invented people, as far as this file reads them. */
interface Request {
  inventedPeople?: unknown;
}

/** One placeholder taken out of a description. */
export interface Replaced {
  /** The description's id. */
  in: string;
  /** The placeholder as written, brackets and all. */
  was: string;
  /** What it became. */
  now: string;
}

/**
 * Whether a bracketed run is not a placeholder: a lyric tag, a markdown link's text, a number ("[1]"), an
 * editorial mark ("[sic]", "[...]"), a checkbox ("[ ]", "[x]") or a decline note the kit reads.
 */
function kept(inner: string, after: string): boolean {
  const t = inner.trim();
  return after.startsWith("(") || /^\d+$/.test(t) || LYRIC_TAG.test(t) || EDITORIAL.test(t) || CHECKBOX.test(inner) || /^not (written|drafted)\b/i.test(t);
}

/** Whether a bracketed run is a stage direction ("[pause]", "[Laughs]"), to drop. */
const isStageDirection = (inner: string) => STAGE_DIRECTIONS.has(inner.replace(/\s+/g, " ").trim().toLowerCase());

/** Tidies the space a dropped stage direction leaves: one space between words, none at a line's ends or before punctuation, and no line left empty. */
function tidy(text: string): string {
  if (!text.includes(DROPPED)) return text;
  return text
    .replace(new RegExp(`${DROPPED}([ \\t]*${DROPPED})+`, "g"), DROPPED)
    // A line that held only stage directions goes, with its line break.
    .replace(new RegExp(`\\n[ \\t]*${DROPPED}[ \\t]*(?=\\n|$)`, "g"), "")
    .replace(new RegExp(`^[ \\t]*${DROPPED}[ \\t]*\\n`), "")
    .replace(new RegExp(`(^|\\n)[ \\t]*${DROPPED}[ \\t]*`, "g"), "$1")
    .replace(new RegExp(`[ \\t]*${DROPPED}[ \\t]*(?=[.,!?;:)\\]]|\\n|$)`, "g"), "")
    .replace(new RegExp(`[ \\t]*${DROPPED}[ \\t]*`, "g"), " ");
}

const norm = (s: string) => s.replace(/[\[\]]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** The invented person the request lists with this placeholder as their name or `also`, if any. */
function inventedFor(request: Request, inner: string): string | undefined {
  const want = norm(inner);
  if (!want) return undefined;
  for (const p of Array.isArray(request?.inventedPeople) ? request.inventedPeople : []) {
    const name = typeof p?.name === "string" ? p.name.trim() : "";
    if (!name || /[\[\]]/.test(name)) continue;
    const labels = [name, ...(Array.isArray(p?.also) ? p.also : [])].filter((x): x is string => typeof x === "string");
    if (labels.some((l) => norm(l) === want)) return name;
  }
  return undefined;
}

const DETERMINER = /^(the|a|an|our|their|his|her|its|this|that|your|my)$/i;

/**
 * What a placeholder is, in plain words: "[Housebuilder]" is "the housebuilder", "[Developer B]" "the developer",
 * "[Housing association C]" "the housing association", "[local MP]" "the local MP", "[the councillor]" "the
 * councillor"; one that only stands for a name ("[fake name]", "[Name]") is "someone", and "[Candidate name]"
 * "the candidate". `determined` says the text already has "the" (or another determiner) before it.
 */
export function describePlaceholder(inner: string, determined = false): string {
  let words = inner.replace(/[_*]/g, " ").trim().split(/\s+/).filter(Boolean);
  // A trailing label that tells several apart ("Developer B", "Councillor 2"): the description drops it. A number is a
  // label only up to two digits, so a year stays ("[Housing plan 2024]" is "the housing plan 2024"; kit 0.4.4).
  if (words.length > 1 && /^([A-Z]|\d{1,2})$/.test(words.at(-1)!)) words = words.slice(0, -1);
  // "name", "fake name", "name of the developer", "candidate's name": the name goes, what it is the name of stays.
  const lower = words.map((w) => w.toLowerCase());
  const at = lower.findIndex((w) => /^name'?s?$/.test(w));
  if (at >= 0) {
    if (lower[at + 1] === "of") words = words.slice(at + 2);
    else words = words.slice(0, at).filter((w) => !/^(fake|real|full|first|last|insert|invented|made-up|their|his|her)$/i.test(w));
    words = words.map((w) => w.replace(/'s$/i, ""));
    if (!words.length) return "someone";
  }
  // Lower case, except a word in capitals ("MP", "NHS").
  words = words.map((w) => (/^[A-Z0-9]{2,}s?$/.test(w) ? w : w.toLowerCase()));
  if (DETERMINER.test(words[0])) return (determined ? words.slice(1) : words).join(" ") || "someone";
  return determined ? words.join(" ") : `the ${words.join(" ")}`;
}

/**
 * Whether the line a placeholder sits on is written in capitals: it has letters outside its brackets, and none of
 * them is lower case. Mixed-case text is not, so it keeps the sentence-start rule alone.
 */
function inCapitals(text: string, offset: number): boolean {
  const start = text.lastIndexOf("\n", offset - 1) + 1;
  const end = text.indexOf("\n", offset);
  const outside = text.slice(start, end < 0 ? undefined : end).replace(/\[[^\[\]\n]*\]/g, "");
  return /\p{L}/u.test(outside) && !/\p{Ll}/u.test(outside);
}

/** A text with its placeholders taken out, and what each became. */
export function replacePlaceholders(request: Request, text: string): { text: string; replaced: { was: string; now: string }[] } {
  const replaced: { was: string; now: string }[] = [];
  const out = text.replace(BRACKETED, (whole, inner: string, offset: number, all: string) => {
    if (kept(inner, all.slice(offset + whole.length))) return whole;
    if (isStageDirection(inner)) {
      replaced.push({ was: whole, now: "" });
      return DROPPED;
    }
    // An aside keeps its words exactly, in round brackets, unless the request lists it as an invented person's name.
    if (!inventedFor(request, inner) && isAside(inner)) {
      replaced.push({ was: whole, now: `(${inner})` });
      return `(${inner})`;
    }
    const before = all.slice(0, offset);
    const determined = /(^|\s)(the|a|an|our|their|his|her|its|this|that|your|my)\s+$/i.test(before);
    let now = inventedFor(request, inner) ?? describePlaceholder(inner, determined);
    // A capital where a sentence starts.
    if (/(^|[.!?]["'”’)]?\s+|\n\s*)$/.test(before) && !inventedFor(request, inner)) now = now.charAt(0).toUpperCase() + now.slice(1);
    // A line written in capitals (a strap: "[HOUSEBUILDER] MOVES IN") keeps its case, an invented name included.
    if (inCapitals(all, offset)) now = now.toUpperCase();
    replaced.push({ was: whole, now });
    return now;
  });
  return { text: tidy(out), replaced };
}

/**
 * The kit's backstop for the ruling: every string in every description's title and body, however deep, with its
 * bracketed placeholders taken out (replacePlaceholders) and its stage directions ("[pause]") dropped. Lyric tags,
 * a markdown link's text, a bracketed number, a checkbox and the editorial marks [sic], [...] and […] are kept, and
 * an aside ("[see valecouncil.gov.uk]", "[Source: …]", "[ENDS]") keeps its words in round brackets. Each change is
 * recorded in one `thought` event, when `events` is given (the kit gives it only to a component whose descriptor
 * emits `thought`, since the hub's checker fails an event kind a descriptor doesn't list), so the run check can
 * show it. Returns the descriptions, changed in place.
 */
export function withoutPlaceholders<D extends { id?: string; title?: string; body: Record<string, unknown> }>(
  request: Request,
  descriptions: D[],
  events?: Events,
): D[] {
  const all: Replaced[] = [];
  for (const d of descriptions) {
    if (!d || typeof d !== "object") continue;
    const id = typeof d.id === "string" ? d.id : "";
    const fix = (s: string) => {
      const r = replacePlaceholders(request, s);
      for (const x of r.replaced) all.push({ in: id, ...x });
      return r.text;
    };
    const walk = (v: unknown): unknown => {
      if (typeof v === "string") return fix(v);
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i++) v[i] = walk(v[i]);
        return v;
      }
      if (v && typeof v === "object") {
        for (const [k, x] of Object.entries(v)) (v as Record<string, unknown>)[k] = walk(x);
        return v;
      }
      return v;
    };
    if (typeof d.title === "string") d.title = fix(d.title);
    if (d.body && typeof d.body === "object") walk(d.body);
  }
  if (all.length && events) {
    const list = all.map((r) => `${r.was} → ${r.now || "dropped"}`).join("; ");
    events.add("thought", `Took out ${all.length} bracketed placeholder${all.length === 1 ? "" : "s"}: ${list}`, { detail: { placeholders: all } });
  }
  return descriptions;
}

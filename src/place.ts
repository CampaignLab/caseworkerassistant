// Where a run is set, from its request's dossiers (2026-11-23: a Congleton Test run got a
// canvass brief for "Harbour View, Barry"). Every scenario names its constituency as a dossier,
// place-<name>-constituency. The Vale's own data stays as it was for a Vale run, or a request with no
// place at all (the older fixtures); anywhere else the component's invented people and patches move to
// the run's place, so no Vale town, street or story comes with them.

const VALE_ID = "place-vale-of-glamorgan-constituency";
const LOWER = new Set(["and", "of", "the", "upon", "in", "by", "with"]);
const HYPHEN = new Set(["on", "under", "le", "en"]);

export interface Place {
  /** True for the Vale of Glamorgan, or when the request names no place. */
  vale: boolean;
  /** The constituency as the screens name it: "Vale of Glamorgan", "Congleton", "Stoke-on-Trent Central". */
  area: string;
}

/** A constituency's name from its dossier slug: "stoke-on-trent-central" → "Stoke-on-Trent Central". */
export function nameOfSlug(slug: string): string {
  const words = slug.split("-").filter(Boolean);
  let out = "";
  words.forEach((w, i) => {
    if (i > 0 && HYPHEN.has(w) && i < words.length - 1) {
      out += `-${w}-`;
      return;
    }
    const word = i > 0 && LOWER.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1);
    out += out === "" || out.endsWith("-") ? word : ` ${word}`;
  });
  return out;
}

export function placeOf(dossiers: { id: string }[] = []): Place {
  const ids = dossiers.map((d) => d.id);
  const slug = ids.map((id) => /^place-(.+)-constituency$/.exec(id)?.[1]).find(Boolean);
  if (!slug || ids.includes(VALE_ID)) return { vale: true, area: "Vale of Glamorgan" };
  return { vale: false, area: nameOfSlug(slug) };
}

/** Words that mark the Vale's own data, for the check that none reaches a run set elsewhere. */
export const VALE_WORDS = /\b(Vale of Glamorgan|the Vale|Barry|Llantwit|Cowbridge|Penarth|Rhoose|Sully|Dinas Powys|St Athan|Wenvoe|Holton Road|Maes y Ddraig|St Tathan|Harbour View|Cardiff|Bridgend|Senedd|Bro Radio)\b/;

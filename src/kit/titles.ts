// A description's title is at most 200 characters (component-response.schema.json, maxLength), and about 30
// components could write a longer one (the hub's register, A2). The kit clips every title on the way out, so
// no component's response breaks the contract over a long title and the run builder need not clip it.

/** The longest title a response description may have, counted as JSON Schema counts maxLength: in code points. */
export const MAX_TITLE = 200;

/** How far back from the cut a word boundary is looked for. */
const WORD_WINDOW = 40;

/**
 * A title clipped to MAX_TITLE code points (not UTF-16 units, so an emoji is one and is never split): cut at
 * the last space in the final 40 characters when there is one, else mid-word, and ended with "…", which
 * counts toward the 200. A title of 200 or fewer comes back untouched.
 */
export function clipTitle(title: string): string {
  const points = [...title];
  if (points.length <= MAX_TITLE) return title;
  const room = MAX_TITLE - 1; // for the "…"
  let cut = room;
  for (let i = room; i >= room - WORD_WINDOW; i--) {
    if (/\s/u.test(points[i])) {
      cut = i;
      break;
    }
  }
  return points.slice(0, cut).join("").trimEnd() + "…";
}

/** Clips every description's title (clipTitle), in place, and returns the descriptions. */
export function clipTitles<D extends { title?: string }>(descriptions: D[]): D[] {
  for (const d of descriptions) if (d && typeof d.title === "string") d.title = clipTitle(d.title);
  return descriptions;
}

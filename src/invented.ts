// The scenario's invented people, as the casework assistant meets them (contracts 0.18.0's inventedPeople; soak
// scenario 10, where a component judged an invented speaker real and declined it). The request's list wins over the
// call's own inputs.realPeople and over the model's judgement: a candidate or resident it invents is never refused as
// real, and nobody it invents is ever listed in a case's realPeople. A name field is read with the kit's
// inventedField, so a field naming a real person beside an invented one stays real. A decline's reason is the model's
// own, kept (F4 rule 4), unless it names only people the request invents (the kit's inventedOnlyIn). With no
// inventedPeople (a request before 0.18.0), nobody is invented: decision 15's safe side.

import { inventedField, inventedOnlyIn } from "./kit/names.ts";
import { namesOnlyInvented } from "./kit/people.ts";
import type { Description, RealPerson } from "./kit/types.ts";

type Request = Parameters<typeof inventedOnlyIn>[0];

/** The real people the call's inputs give, less each one the request invents: its inventedPeople wins. */
export function realOnly<P extends { name: string }>(request: Request, people: P[] = []): P[] {
  return people.filter((p) => !namesOnlyInvented(request, p.name));
}

/** The description with nobody the request invents in its realPeople, whoever put them there. */
export function withoutInvented(request: Request, d: Description): Description {
  const body = d.body as { realPeople?: RealPerson[] };
  if (!Array.isArray(body?.realPeople)) return d;
  return { ...d, body: { ...d.body, realPeople: body.realPeople.filter((p) => !inventedField(request, p.name)) } };
}

/**
 * A decline's reason, as shown: kept, unless it names only people the request invents, when it says so instead of
 * calling them real (the model was told who is invented, and asked once more, before this).
 */
export function declineReason(request: Request, reason: string): string {
  const names = inventedOnlyIn(request, reason);
  if (!names.length) return reason;
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return `The model would not draft it, though ${list} ${names.length === 1 ? "is" : "are"} invented for this story, not real.`.slice(0, 500);
}

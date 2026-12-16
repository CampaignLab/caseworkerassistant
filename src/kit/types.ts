// The parts of the hub's contracts a component handles, as TypeScript types.
// The JSON Schemas in contracts/ are the source; these follow them loosely, and
// every request and response is checked against the schemas themselves.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface Actor {
  kind: "component" | "shared-tool" | "run-builder" | "show-player" | "person";
  name: string;
  implementation?: string;
}

export interface RealPerson {
  name: string;
  publicRole: string;
  how: "depicts" | "names";
}

export interface ComponentRequest {
  contractsVersion: string;
  requestId: string;
  runId: string;
  beat: string;
  component: { name: string; implementation: string };
  inputs: Record<string, unknown>;
  fidelity: Record<string, string>;
  dossiers: { id: string; version: string }[];
  facts: Fact[];
  substitutes?: Record<string, unknown>[];
  stakeholder?: { role: string; organisation?: string; note?: string };
  timeLimitMs?: number;
  /** Earlier outputs of the run this call is given (0.5.0); read them with contextOf. */
  context?: ContextItem[];
  /** The people the run's scenario invents (contracts 0.18.0): read them with isInvented and inventedLine. */
  inventedPeople?: InventedPerson[];
  /**
   * Why the call is made (contracts 0.44.0): its beat's intent and its scenario's thesis, whichever there is. The kit
   * holds it while the request is answered, and storySoFar gives it to the model; a component never writes it.
   */
  why?: { intent?: string; thesis?: string };
}

/** One person the scenario invents, as a request's inventedPeople carries them (contracts 0.18.0). */
export interface InventedPerson {
  /** Their full name, as the scenario writes it. */
  name: string;
  /** Who they are in the story, in a few words. */
  who: string;
  /** Other names they go by in the story. */
  also?: string[];
}

/** One earlier output of the run, as a request's context carries it (contracts 0.5.0). */
export interface ContextItem {
  /** The output's name in the scenario, which is its asset's id in the run. */
  id: string;
  /** Who wrote it. */
  by: Actor;
  title?: string;
  description: { format: string; body: Record<string, unknown> & { realPeople: RealPerson[] } };
}

export interface Fact {
  id: string;
  claim: string;
  value: Json;
  /** Whether a person, or from 0.10.0 its source, has checked it; the dossier library's export includes unchecked facts. */
  check?: { status: "unchecked" | "checked" | "corrected" | "rejected"; by?: string; at?: string; note?: string; bySource?: true };
  [key: string]: unknown;
}

export interface Description {
  id: string;
  mediaType: string;
  title?: string;
  /** `<media type>-description/<version>`, one of the formats the contracts define. */
  format: string;
  body: Record<string, unknown> & { realPeople: RealPerson[] };
  /** The component would not write it (contracts 0.7.0); the body says what was not written. See declinedDescription in src/kit/items.ts. */
  declined?: boolean;
  declinedReason?: string;
}

export interface Event {
  runId: string;
  seq: number;
  at: string;
  by: Actor;
  kind: string;
  summary: string;
  parentSeq?: number;
  storyTime?: string;
  counters?: Record<string, number>;
  secondScreen?: boolean;
  detail?: Record<string, unknown>;
  refs?: { facts?: string[]; assets?: string[]; exposureNotes?: string[]; substitutes?: string[] };
}

export interface ModelCost {
  provider?: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  amount?: number;
}

export interface Cost {
  amount: number;
  currency: string;
  models?: ModelCost[];
  services?: { service: string; units?: string; amount: number }[];
}

export type ErrorCode =
  | "bad-inputs"
  | "unsupported-version"
  | "unsupported-implementation"
  | "timeout"
  | "upstream-failed"
  | `x-${string}`;

export interface ComponentResponse {
  contractsVersion: string;
  requestId: string;
  runId: string;
  component: { name: string; implementation: string };
  status: "ok" | "partial" | "failed";
  error?: { code: ErrorCode; message: string; retryable: boolean };
  descriptions: Description[];
  facts: Fact[];
  exposureNotes: Record<string, unknown>[];
  substitutes: Record<string, unknown>[];
  events: Event[];
  cost: Cost;
  durationMs?: number;
}

export interface Descriptor {
  contractsVersion: string;
  name: string;
  title: string;
  kind: "real" | "stand-in" | "demo-only";
  does: string;
  /** Where its code is kept (https://github.com/CampaignLab/<name>); the run copies it (decision 21). */
  repository?: string;
  /** Its own version (0.6.0, decision 21): bumped in the pull request that changes what it does. */
  version?: string;
  inputs: { schema: string };
  describes: string[];
  records?: string[];
  emits: string[];
  implementations: { name: string; minimumViable: boolean; how: string; costPerRun: { amount: number; currency: string; basis: string } }[];
  /** The context it reads (0.5.0): description formats, and what it does with them. */
  context?: { formats: string[]; uses?: string };
}

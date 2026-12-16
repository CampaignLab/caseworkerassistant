// What every component is, and the one function that answers a component
// request: check it, run the implementation it names, and return a checked
// component response. A component's own code never builds a response itself.

import { checkRequest, checkResponse, contractsVersion, inputsChecker } from "./contract.ts";
import { Events } from "./events.ts";
import { markShownReal } from "./names.ts";
import { keepRealPeople } from "./people.ts";
import { withoutPlaceholders } from "./placeholders.ts";
import { clipTitles } from "./titles.ts";
import { withWhy } from "./why.ts";
import type { ComponentRequest, ComponentResponse, Cost, Description, Descriptor, ErrorCode, Fact } from "./types.ts";

/** What an implementation is given. */
export interface Context {
  request: ComponentRequest;
  /** The request's inputs, already checked against the component's input schema. */
  inputs: Record<string, unknown>;
  /** Add the component's events here; they are numbered for you. */
  events: Events;
  /** Aborted when the request's time limit passes. Pass it to anything slow. */
  signal: AbortSignal;
}

/** What an implementation returns. Everything but descriptions may be left out. */
export interface Result {
  descriptions: Description[];
  facts?: Fact[];
  exposureNotes?: Record<string, unknown>[];
  substitutes?: Record<string, unknown>[];
  cost?: Cost;
  /** partial, with an error saying what is missing; ok when absent. */
  partial?: { code: ErrorCode; message: string; retryable: boolean };
}

export type Implementation = (context: Context) => Promise<Result>;

export interface Component {
  descriptor: Descriptor;
  inputsSchema: object;
  /** By the names the descriptor gives them. */
  implementations: Record<string, Implementation>;
  /**
   * The oldest contracts version whose requests it takes, when that is later than the kit's oldest: for a
   * component that writes a format a response in an earlier version may not carry (the Song maker's
   * audio-description/0.8.0). A request below it is answered unsupported-version, and GET /health names
   * the versions from it up.
   */
  takesFrom?: string;
}

/** Whether version a is earlier than version b ("0.7.1" is earlier than "0.8.0"). */
export function versionBelow(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split(".").map(Number));
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0);
  return false;
}

/**
 * Throw this from an implementation to fail with a contract error code. The message follows the hub's
 * BUILDING.md, *Error messages*: plain words on what failed and why, the thing that failed by name, what to do
 * next, and a code at the end, `(<repository>/<what-failed>)`, that one grep finds. The kit's own codes are
 * `(component-kit/…)`. Pass the error that caused it as `cause`, so the log keeps it.
 */
export class ComponentError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly retryable = false,
    /** What the call spent before it failed, if anything: reported on the failed response. */
    readonly cost?: Cost,
    cause?: unknown,
  ) {
    super(message, cause === undefined ? undefined : { cause });
  }
}

/** Where the kit logs a failure: once, with its code, and the cause's stack. Quiet under the test runner. */
export type Log = (line: string, cause?: unknown) => void;
export const logError: Log = (line, cause) => {
  if (process.env.NODE_TEST_CONTEXT) return;
  if (cause === undefined) console.error(line);
  else console.error(line, cause);
};

/** An error's message, or the value as text. */
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const NO_COST: Cost = { amount: 0, currency: "USD" };

export interface Answer {
  /** 200 for any component response, ok or failed; 400 when the request is not a component request for this component. */
  httpStatus: number;
  body: ComponentResponse | { error: string; details: string[] };
}

export function makeHandler(component: Component, now: () => Date = () => new Date(), log: Log = logError) {
  const checkInputs = inputsChecker(component.inputsSchema);
  const { descriptor } = component;
  const title = descriptor.title ?? descriptor.name;
  /** A refusal of the request itself (HTTP 400), logged once. */
  const refuse = (error: string, details: string[] = []): Answer => {
    log(`${descriptor.name}: refused a request: ${error}${details.length ? ` ${details.slice(0, 5).join("; ")}` : ""}`);
    return { httpStatus: 400, body: { error, details } };
  };

  return async function handle(body: unknown): Promise<Answer> {
    const started = Date.now();
    const request = checkRequest(body);
    if (!request.ok) {
      return refuse(
        `Not a component request: the body doesn't meet the contracts' component-request schema, so ${title} can't answer it. The details say which fields are wrong. (component-kit/request-invalid)`,
        request.errors,
      );
    }
    const req = body as ComponentRequest;
    if (req.component.name !== descriptor.name) {
      return refuse(
        `This is ${descriptor.name}, but the request is for ${req.component.name}. Check the address the run settings give ${req.component.name}. (component-kit/request-wrong-component)`,
      );
    }
    if (req.context && minor(req.contractsVersion) < 5 && major(req.contractsVersion) === 0) {
      return refuse(
        `The request is in contracts ${req.contractsVersion} but carries context, which is new in 0.5.0. Send it in 0.5.0 or later, or leave context out. (component-kit/request-context-too-early)`,
      );
    }

    const events = new Events(req.runId, { kind: "component", name: descriptor.name, implementation: req.component.implementation }, now);
    const respond = (result: Partial<ComponentResponse>): Answer => {
      const response: ComponentResponse = {
        contractsVersion: req.contractsVersion,
        requestId: req.requestId,
        runId: req.runId,
        component: req.component,
        status: "ok",
        descriptions: [],
        facts: [],
        exposureNotes: [],
        substitutes: [],
        events: events.list,
        cost: NO_COST,
        ...result,
        durationMs: Date.now() - started,
      };
      const checked = checkResponse(response);
      if (checked.ok) return { httpStatus: 200, body: response };
      // A bug in the component: say so in a response that is itself valid.
      const failed: ComponentResponse = {
        ...response,
        status: "failed",
        error: {
          code: "x-invalid-response",
          message: `${title}'s response broke the contract, which is a bug in the component: ${checked.errors.slice(0, 5).join("; ")}. Run npm test in ${descriptor.name}'s repository to find it. (component-kit/response-invalid)`,
          retryable: false,
        },
        descriptions: [],
        facts: [],
        exposureNotes: [],
        substitutes: [],
      };
      if (!checkResponse(failed).ok) failed.events = [];
      log(`${descriptor.name}: x-invalid-response: ${failed.error!.message}`);
      return { httpStatus: 200, body: failed };
    };
    const fail = (code: ErrorCode, message: string, retryable: boolean, cost?: Cost, cause?: unknown) => {
      // The screen and the run's note show the message alone, so it says which component failed.
      const said = message.startsWith(title) || message.startsWith(descriptor.name) ? message : `${title}: ${message}`;
      log(`${descriptor.name}: ${code}: ${said}`, cause);
      return respond({ status: "failed", error: { code, message: said, retryable }, ...(cost ? { cost } : {}) });
    };

    if (major(req.contractsVersion) !== major(contractsVersion) || minor(req.contractsVersion) > minor(contractsVersion)) {
      return fail(
        "unsupported-version",
        `built to contracts ${contractsVersion}, so it can't answer a request in ${req.contractsVersion}. Send it in ${contractsVersion} or earlier (GET /health lists the versions it takes), or refresh its contracts. (component-kit/version-too-new)`,
        false,
      );
    }
    if (component.takesFrom && versionBelow(req.contractsVersion, component.takesFrom)) {
      return fail(
        "unsupported-version",
        `takes requests from contracts ${component.takesFrom} only, and this one is in ${req.contractsVersion}. Send it in ${component.takesFrom} or later. (component-kit/version-too-old)`,
        false,
      );
    }
    const implementation = component.implementations[req.component.implementation];
    if (!implementation) {
      const known = Object.keys(component.implementations).join(", ");
      return fail(
        "unsupported-implementation",
        `there is no implementation "${req.component.implementation}"; it has ${known}. Fix the implementation the run settings give ${descriptor.name}. (component-kit/implementation-unknown)`,
        false,
      );
    }
    const inputs = checkInputs(req.inputs);
    if (!inputs.ok) {
      return fail(
        "bad-inputs",
        `the inputs don't meet its schemas/inputs.schema.json: ${inputs.errors.join("; ")}. Fix the inputs the scenario's call gives ${descriptor.name}. (component-kit/inputs-invalid)`,
        false,
      );
    }

    const controller = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      if (req.timeLimitMs) {
        timer = setTimeout(() => {
          controller.abort();
          reject(
            new ComponentError(
              "timeout",
              `no answer within the request's time limit of ${req.timeLimitMs} ms, so the call was stopped. The run builder tries once more; if it keeps happening, raise the call's time limit. (component-kit/time-limit-passed)`,
              true,
            ),
          );
        }, req.timeLimitMs);
      }
    });
    try {
      // The request's why (contracts 0.44.0), held for the implementation and all it awaits, so storySoFar gives it to the model.
      const result = await Promise.race([withWhy(req.why, () => implementation({ request: req, inputs: req.inputs, events, signal: controller.signal })), timeout]);
      return respond({
        status: result.partial ? "partial" : "ok",
        ...(result.partial ? { error: result.partial } : {}),
        // Decision 15, whatever the implementation wrote (hub H51): a real person the request gives, named, is listed.
        // And every title fits the contract's 200 characters (A2): clipped at a word, ending "…".
        // And a real person a video shot shows or voices is listed depicts, whatever the component listed (names.ts).
        // And no bracketed placeholder reaches the show (2026-12-02): taken out first, so the rest read the result.
        descriptions: clipTitles(markShownReal(req, keepRealPeople(req, withoutPlaceholders(req, result.descriptions, descriptor.emits?.includes("thought") ? events : undefined)))),
        facts: result.facts ?? [],
        exposureNotes: result.exposureNotes ?? [],
        substitutes: result.substitutes ?? [],
        cost: result.cost ?? NO_COST,
      });
    } catch (error) {
      if (error instanceof ComponentError) return fail(error.code, error.message, error.retryable, error.cost, error.cause);
      // Not thrown on purpose: a bug, or a library's own error. Its words are kept, its stack goes to the log.
      return fail(
        "upstream-failed",
        `its ${req.component.implementation} implementation failed unexpectedly: ${messageOf(error) || "no message"}. The run builder tries once more; the stack is in ${descriptor.name}'s log. (component-kit/implementation-crashed)`,
        true,
        undefined,
        error,
      );
    } finally {
      clearTimeout(timer);
    }
  };
}

const major = (v: string) => Number(v.split(".")[0]);
const minor = (v: string) => Number(v.split(".")[1]);

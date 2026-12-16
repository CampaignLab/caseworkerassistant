// Checks requests, responses and the descriptor against the hub's contracts,
// pinned in contracts/ (see contracts/PINNED.md).

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";

// ajv-formats is CommonJS; its default export arrives one level down under NodeNext.
const addFormats = addFormatsModule as unknown as (ajv: Ajv2020) => Ajv2020;

export const root = fileURLToPath(new URL("../../", import.meta.url));
const schemasDir = join(root, "contracts", "schemas");

const HUB = "https://github.com/CampaignLab/campaign-hub/blob/main/contracts/schemas/";

function schemaFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? schemaFiles(join(dir, entry.name)) : entry.name.endsWith(".schema.json") ? [join(dir, entry.name)] : [],
  );
}

const ajv = new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
addFormats(ajv);
for (const file of schemaFiles(schemasDir)) ajv.addSchema(JSON.parse(readFileSync(file, "utf8")));

function hub(name: string): ValidateFunction {
  const validate = ajv.getSchema(HUB + name);
  if (!validate) {
    throw new Error(
      `The pinned contracts in contracts/ have no ${name}, so they are out of date or broken. Refresh them with npm run contracts:pull. (component-kit/contracts-schema-missing)`,
    );
  }
  return validate;
}

/**
 * The contracts version these schemas are, from the run manifest's contractsVersion:
 * a const up to 0.3.0; from 0.4.0 an enum of the versions it accepts, the last the current.
 */
const manifestVersion = (
  JSON.parse(readFileSync(join(schemasDir, "run-manifest.schema.json"), "utf8")) as {
    properties: { contractsVersion: { const?: string; enum?: string[] } };
  }
).properties.contractsVersion;
export const contractsVersion: string = manifestVersion.const ?? manifestVersion.enum!.at(-1)!;

/** Every contracts version whose requests the kit takes, oldest first, as GET /health names them (contracts 0.7.0). */
export const contractsVersions: string[] = manifestVersion.enum ?? [contractsVersion];

export interface Check {
  ok: boolean;
  errors: string[];
}

function check(validate: ValidateFunction, value: unknown): Check {
  const ok = validate(value) as boolean;
  return { ok, errors: ok ? [] : describe(validate.errors ?? []) };
}

function describe(errors: ErrorObject[]): string[] {
  return errors.map((e) => `${e.instancePath || "/"} ${e.message ?? e.keyword}`);
}

export const checkRequest = (value: unknown) => check(hub("component-request.schema.json"), value);
export const checkResponse = (value: unknown) => check(hub("component-response.schema.json"), value);
export const checkDescriptor = (value: unknown) => check(hub("component.schema.json"), value);

/** Checks a component's own inputs against its input schema (schemas/inputs.schema.json). */
export function inputsChecker(schema: object): (value: unknown) => Check {
  const validate = ajv.compile(schema);
  return (value) => check(validate, value);
}

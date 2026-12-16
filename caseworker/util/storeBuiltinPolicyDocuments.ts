import { existsSync } from "fs";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

import storePolicyDocuments from "./storePolicyDocuments.ts";

/**
 * Store local policy documents in a Weaviate collection.
 *
 * The documents are kept outside the repository, in data/policy (PDF or text).
 *
 * @param collectionName
 *   The name of the Weaviate collection to store the documents in.
 * @returns
 *   A promise that resolves when the documents have been stored.
 * @example
 *   await storeBuiltinPolicyDocuments("my_collection");
 */
async function storeBuiltinPolicyDocuments(collectionName: string) {
  const dirname = path.join(
    path.dirname(fileURLToPath(import.meta.url)),
    "../data/policy"
  );
  if (!existsSync(dirname)) {
    throw new Error(
      `No local policy documents: put PDF or text files in '${dirname}' (see README).`
    );
  }
  const filenames = (await fs.readdir(dirname)).filter(
    (filename) => !filename.startsWith(".")
  );
  if (!filenames.length) {
    throw new Error(`No policy documents found in '${dirname}'.`);
  }
  const filepaths = filenames.map((filename) => path.join(dirname, filename));
  await storePolicyDocuments(collectionName, filepaths);
}

export default storeBuiltinPolicyDocuments;

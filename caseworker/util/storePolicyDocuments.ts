import path from "path";

import weaviateCollectionGetOrCreate from "../lib/weaviate/weaviateCollectionGetOrCreate.ts";
import weaviateObjectsStore from "../lib/weaviate/weaviateObjectsStore.ts";
import chunkDocument from "./chunkDocument.ts";

/**
 * Store a policy document in a Weaviate collection.
 *
 * @param collectionName
 *   The name of the Weaviate collection to store the documents in.
 * @param documentPaths
 *   The file paths of the documents to store.
 * @returns
 *   A promise that resolves when the documents have been stored.
 * @example
 *   await storePolicyDocuments(collection, ["path/to/policy-1.pdf", "path/to/policy-2.pdf"]);
 */
async function storePolicyDocuments(
  collectionName: string,
  documentPaths: string[]
) {
  const collection = await weaviateCollectionGetOrCreate(collectionName);

  const documentObjects = await Promise.all(
    documentPaths.map(async (documentPath) => {
      const chunkedDocument = await chunkDocument(documentPath);
      return chunkedDocument.map((chunk, index) => ({
        content: chunk.text,
        fileName: path.basename(documentPath),
        index,
      }));
    })
  );
  const objects = documentObjects.flat();

  try {
    await weaviateObjectsStore(collection, objects);
  } catch (error) {
    console.error("Error storing documents:", error);
  }
}

export default storePolicyDocuments;

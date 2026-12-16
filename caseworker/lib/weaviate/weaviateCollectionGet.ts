import { WeaviateCollectionNotFoundError } from "../error.ts";
import type { Collection } from "../types.ts";
import weaviateClientGet from "./weaviateClientGet.ts";

interface WeaviateCollectionGet extends Function {
  (collectionName: string): Promise<Collection>;
  collectionsCache: Record<string, Collection>;
}

/**
 * Retrieve an existing Weaviate collection by name, reusing an instance if it
 * already exists.
 *
 * @param collectionName
 *   The name of the Weaviate collection to retrieve.
 * @returns
 *   A promise that resolves to the retrieved Weaviate collection.
 * @throws
 *   If the collection retrieval fails, or if the collection does not exist.
 * @example
 *   await weaviateCollectionGet("my_collection");
 */
const weaviateCollectionGet: WeaviateCollectionGet = async function (
  collectionName
) {
  if (!weaviateCollectionGet.collectionsCache[collectionName]) {
    const client = await weaviateClientGet();

    try {
      const collection = client.collections.get(collectionName);

      // Check if the collection actually exists
      try {
        await collection.config.get();
      } catch (error) {
        if (error.code === 404) {
          throw new WeaviateCollectionNotFoundError(collectionName);
        } else {
          console.error("Error checking collection existence:", error);
          throw error;
        }
      }

      weaviateCollectionGet.collectionsCache[collectionName] =
        collection as Collection;
      console.info("Retrieved collection:", collectionName);
    } catch (error) {
      if (!(error instanceof WeaviateCollectionNotFoundError)) {
        console.error("Error retrieving collection:", error);
      }
      throw error;
    }
  }

  return weaviateCollectionGet.collectionsCache[collectionName];
};
weaviateCollectionGet.collectionsCache = {};

export default weaviateCollectionGet;

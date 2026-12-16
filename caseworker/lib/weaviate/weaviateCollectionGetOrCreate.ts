import { WeaviateCollectionNotFoundError } from "../error.ts";
import type { Collection } from "../types.ts";
import weaviateCollectionCreate from "./weaviateCollectionCreate.ts";
import weaviateCollectionGet from "./weaviateCollectionGet.ts";

interface WeaviateCollectionGetOrCreate extends Function {
  (collectionName: string): Promise<Collection>;
}

/**
 * Get a Weaviate collection. If it does not exist, create it and return it.
 *
 * @param collectionName
 *   The name of the Weaviate collection to get or create.
 * @returns
 *   A promise that resolves to the Weaviate collection.
 * @throws
 *   If the collection retrieval fails for reasons other than it not existing.
 * @example
 *   await weaviateCollectionGetOrCreate("my_collection");
 */
const weaviateCollectionGetOrCreate: WeaviateCollectionGetOrCreate =
  async function (collectionName) {
    try {
      return await weaviateCollectionGet(collectionName);
    } catch (error) {
      if (error instanceof WeaviateCollectionNotFoundError) {
        console.info("Collection not found, creating:", collectionName);
        return await weaviateCollectionCreate(collectionName);
      } else {
        console.error("Error retrieving collection:", error);
        throw error;
      }
    }
  };

export default weaviateCollectionGetOrCreate;

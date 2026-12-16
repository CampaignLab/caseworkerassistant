import { DEFAULT_WEAVIATE_COLLECTION_SCHEMA } from "../constants.ts";
import type { Collection } from "../types.ts";
import weaviateClientGet from "./weaviateClientGet.ts";
import weaviateCollectionGet from "./weaviateCollectionGet.ts";

interface WeaviateCollectionCreate extends Function {
  (collectionName: string): Promise<Collection>;
}

/**
 * Create a new Weaviate collection.
 *
 * @param collectionName
 *   The name of the Weaviate collection to create.
 * @returns
 *   A promise that resolves to the created Weaviate collection.
 * @throws
 *   If the collection creation fails.
 * @example
 *   await weaviateCollectionCreate("my_new_collection");
 */
const weaviateCollectionCreate: WeaviateCollectionCreate = async function (
  collectionName
) {
  const client = await weaviateClientGet();

  try {
    const newCollection = await client.collections.create({
      ...DEFAULT_WEAVIATE_COLLECTION_SCHEMA,
      name: collectionName,
    });

    // Cache the new collection with the get function
    weaviateCollectionGet.collectionsCache[collectionName] = newCollection;
    console.info("Created collection:", collectionName);
    return newCollection;
  } catch (error) {
    console.error("Error creating collection:", error);
    throw error;
  }
};

export default weaviateCollectionCreate;

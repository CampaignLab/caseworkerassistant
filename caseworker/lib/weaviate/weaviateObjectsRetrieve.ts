import { DEFAULT_WEAVIATE_COLLECTION_SCHEMA } from "../constants.ts";
import type { Collection, RemoteObject } from "../types.ts";

interface WeaviateObjectsRetrieve extends Function {
  (
    collection: Collection,
    searchText: string
  ): Promise<RemoteObject[]>;
}

/**
 * Retrieve objects from a Weaviate collection by search text.
 *
 * @param collection
 *   The Weaviate collection to search.
 * @param searchText
 *   The text used to find relevant objects within the collection.
 * @returns
 *   A promise that resolves to a list of retrieved objects.
 * @throws
 *   If retrieving objects fails.
 * @example
 *   await weaviateObjectsRetrieve(
 *     collection,
 *     "search text"
 *   );
 */
const weaviateObjectsRetrieve: WeaviateObjectsRetrieve = async function (
  collection,
  searchText
) {
  try {
    const properties = DEFAULT_WEAVIATE_COLLECTION_SCHEMA.properties.map(
      (property) => property.name
    );
    const objects = (
      await collection.query.nearText([searchText], {
        returnProperties: properties,
        limit: Infinity,
      })
    ).objects as unknown as (RemoteObject & Record<string, unknown>)[];
    console.info(
      "Retrieved objects from collection:",
      objects.map(({ uuid }) => uuid)
    );
    return objects;
  } catch (error) {
    console.error("Error retrieving objects from collection:", error);
    throw error;
  }
};

export default weaviateObjectsRetrieve;

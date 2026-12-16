import { randomUUID } from "crypto";

import type { Collection, LocalObject } from "../types.ts";

type ObjectUuid = string;

interface WeaviateObjectsStore extends Function {
  (
    collection: Collection,
    objects: LocalObject[]
  ): Promise<ObjectUuid[]>;
}

/**
 * Store objects in a Weaviate collection.
 *
 * @param collection
 *   The Weaviate collection to store objects in.
 * @param objects
 *   The list of objects to store.
 * @returns
 *   A promise that resolves to a list of objects successfully stored.
 * @throws
 *   If storing objects fails.
 * @example
 *   await weaviateDocumentsStore(
 *     collection,
 *     [
 *       { title: "Object 1", content: "Content of object 1" },
 *       { title: "Object 2", content: "Content of object 2" }
 *     ]
 *   );
 */
const weaviateObjectsStore: WeaviateObjectsStore = async function (
  collection,
  objects
) {
  try {
    // TODO: Return object titles along with UUIDs
    const inserted = await collection.data.insertMany(
      objects.map((object) => {
        const uuid = randomUUID();
        return {
          id: uuid,
          properties: { ...object, uuid },
        };
      })
    );
    const insertedUuids = Object.values(inserted.uuids);
    console.info("Stored objects in collection:", insertedUuids);
    return insertedUuids;
  } catch (error) {
    console.error("Error storing objects in collection:", error);
    throw error;
  }
};

export default weaviateObjectsStore;

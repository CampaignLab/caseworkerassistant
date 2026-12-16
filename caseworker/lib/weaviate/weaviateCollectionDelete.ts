import weaviateClientGet from "./weaviateClientGet.ts";
import weaviateCollectionGet from "./weaviateCollectionGet.ts";

interface WeaviateCollectionDelete extends Function {
  (collectionName: string): Promise<void>;
}

/**
 * Delete an existing Weaviate collection by name.
 *
 * @param collectionName
 *   The name of the Weaviate collection to delete.
 * @returns
 *   A promise that resolves once the collection has been deleted.
 * @throws
 *   If the collection deletion fails.
 * @example
 *   await weaviateCollectionDelete("my_collection");
 */
const weaviateCollectionDelete: WeaviateCollectionDelete = async function (
  collectionName
) {
  const client = await weaviateClientGet();

  try {
    client.collections.delete(collectionName);
    console.info("Deleted collection:", collectionName);
    try {
      delete weaviateCollectionGet.collectionsCache[collectionName];
    } catch (error) {
      console.error("Error deleting collection from cache:", error);
    }
  } catch (error) {
    console.error("Error deleting collection:", error);
    throw error;
  }
};

export default weaviateCollectionDelete;

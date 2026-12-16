import weaviateCollectionGetOrCreate from "../lib/weaviate/weaviateCollectionGetOrCreate.ts";
import weaviateObjectsRetrieve from "../lib/weaviate/weaviateObjectsRetrieve.ts";

/**
 * Retrieve policy document chunks from a Weaviate collection.
 *
 * @param collectionName
 *   The name of the Weaviate collection to retrieve the document chunks from.
 * @param searchText
 *   The text used to find relevant documents within the collection.
 * @returns
 *   A promise that resolves when the documents have been stored.
 * @example
 *   await storePolicyDocuments(collection, "search text");
 */
async function retrieveDocumentChunks(
  collectionName: string,
  searchText: string
) {
  const collection = await weaviateCollectionGetOrCreate(collectionName);

  try {
    const chunks = await weaviateObjectsRetrieve(collection, searchText);
    if (chunks.length === 0) {
      console.info("Retrieved no document chunks.");
    } else {
      console.info(`Retrieved ${chunks.length} document chunk(s):`);
      console.log(chunks.map(({ properties }) => properties));
    }
  } catch (error) {
    console.error("Error retrieving documents:", error);
  }
}

export default retrieveDocumentChunks;

/**
 * For handling cases where a collection does not exist in a Weaviate database.
 *
 * @class WeaviateCollectionNotFoundError
 * @extends {Error}
 * @property collectionName
 *   The name of the collection that was not found.
 * @constructor
 * @param collectionName
 *   The name of the collection that was not found.
 * @example
 *   throw new WeaviateCollectionNotFoundError("my_collection");
 *   catch (error) {
 *     if (error instanceof WeaviateCollectionNotFoundError) {
 *       const { collectionName } = error;
 *       ...
 */
class WeaviateCollectionNotFoundError extends Error {
  public collectionName: string;

  constructor(collectionName: string) {
    super(`Weaviate collection '${collectionName}' not found`);
    this.collectionName = collectionName;
    this.name = "WeaviateCollectionNotFoundError";
  }
}

export { WeaviateCollectionNotFoundError };

import type {
  Collection as WeaviateCollection,
  Vectors as WeaviateVectors,
  WeaviateField,
} from "weaviate-client";

export type Collection = WeaviateCollection<
  undefined,
  string,
  WeaviateVectors | undefined
>;

// TODO: Ensure this is up-to-date with DEFAULT_COLLECTION_SCHEMA
export interface LocalObject {
  content: WeaviateField;
  fileName: WeaviateField;
  index: WeaviateField;
}

export interface RemoteObject {
  uuid: WeaviateField;
  properties: LocalObject & { uuid: WeaviateField };
}

// TODO: Fix deprecated "vectorizer" from "weaviate-client"
import { generativeParameters, vectorizer } from "weaviate-client";
import type { CollectionConfigCreate } from "weaviate-client";

export const DEFAULT_CHUNK_OVERLAP = 52;
export const DEFAULT_CHUNK_SIZE = 256;
export const DEFAULT_MAX_TOKENS = 8191;
export const DEFAULT_SIMILARITY_THRESHOLD = 0.48;
export const DEFAULT_WEAVIATE_COLLECTION_SCHEMA = {
  name: "PolicyDocumentChunksMk2",
  description: "A collection for storing policy documents",
  properties: [
    {
      name: "content",
      dataType: "text",
      description: "Content of the chunk",
      skipVectorization: false,
      tokenization: "word",
      vectorizePropertyName: true,
    },
    {
      name: "fileName",
      dataType: "text",
      description: "Filename of the original policy document",
      skipVectorization: false,
      tokenization: "lowercase",
      vectorizePropertyName: true,
    },
    {
      name: "index",
      dataType: "number",
      description: "Index of the chunk in the original policy document",
    },
    {
      name: "uuid",
      dataType: "uuid",
      description: "Unique ID for the chunk",
    },
  ],
  vectorizers: vectorizer.text2VecOpenAI({
    model: "text-embedding-3-large",
    dimensions: 3072,
  }),
  generative: generativeParameters.anthropic({
    maxTokens: 3072,
    model: "claude-sonnet-4-6",
    temperature: 0,
  }),
} satisfies CollectionConfigCreate;

import processInlineReferences from "../../util/processInlineReferences.ts";
import { DEFAULT_WEAVIATE_COLLECTION_SCHEMA } from "../constants.ts";
import type { Collection, RemoteObject } from "../types.ts";

interface WeaviateGenerateGrouped extends Function {
  (
    collection: Collection,
    searchText: string,
    prompt: string
  ): Promise<string>;
}

/**
 * Generate a single unified response against all documents found in a Weaviate
 * collection using a search phrase.
 *
 * @param collection
 *   The Weaviate collection to use.
 * @param searchPhrase
 *   The phrase used to find relevant documents within the collection.
 * @param prompt
 *   The prompt used in generating a single response to all documents.
 * @returns
 *   A promise that resolves to the generated text response.
 * @throws
 *   If the generation fails.
 * @example
 *   await weaviateGenerateGrouped(
 *     collection,
 *     "search phrase",
 *     "Please summarize the documents."
 *   );
 */
const weaviateGenerateGrouped: WeaviateGenerateGrouped = async function (
  collection,
  searchPhrase,
  prompt
) {
  try {
    const config = DEFAULT_WEAVIATE_COLLECTION_SCHEMA.generative;
    const properties = DEFAULT_WEAVIATE_COLLECTION_SCHEMA.properties.map(
      (property) => property.name
    );
    const response = await collection.generate.nearText(
      searchPhrase,
      {
        groupedTask: prompt,
        groupedProperties: properties,
        config,
      },
      {
        returnProperties: properties,
        // Limit the number of objects returned, ensuring the LLM context tokens
        // doesn't exceed the maximum context token limit:
        // Max LLM context tokens (200,000 for Claude Sonnet 4)
        //   ÷ Max tokens per object (8191 for OpenAI embedding models)
        limit: 24,
      }
    );

    const objects = response.objects as unknown as RemoteObject[];
    const groupedText = response.generative?.text ?? "";
    const [processedGroupedText, { indexedObjects }] = processInlineReferences(
      groupedText,
      objects
    );

    console.log(
      [
        "Generated grouped text:",
        "BEGIN GROUPED TEXT >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>",
        groupedText,
        `RETRIEVED OBJECTS (${objects.length}) ${"=".repeat(
          Math.max(0, 59 - String(objects.length).length)
        )}`,
        objects
          .map(({ uuid, properties: { fileName } }) => `${uuid}: ${fileName}`)
          .join("\n"),
        `WITH MAPPED REFERENCES (${indexedObjects.length}) ${"=".repeat(
          Math.max(0, 54 - String(indexedObjects.length).length)
        )}`,
        processedGroupedText,
        "END GROUPED TEXT <<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<",
      ].join("\n")
    );

    return processedGroupedText;
  } catch (error) {
    console.error("Error generating grouped text:", error);
    throw error;
  }
};

export default weaviateGenerateGrouped;

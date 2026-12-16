import { DEFAULT_WEAVIATE_COLLECTION_SCHEMA } from "../constants.ts";
import type { Collection } from "../types.ts";

const FILE_SEPARATOR = String.fromCharCode(28);
const RECORD_SEPARATOR = String.fromCharCode(30);

interface MappedText {
  text: string;
  uuid: string;
}

/**
 * Formats a list of MappedText objects into a string representation.
 * Each MappedText is represented with its UUID and text content,
 * separated by a ruler line, like this:
 *
 * ```
 * d58422bd-3b66-469a-bc9d-984a867d483d ===========================================
 * ```
 *
 * @param mappedTextResponse
 *   The list of MappedText objects to format.
 * @returns
 *   A formatted string containing the MappedText objects.
 */
const formatMappedTextResponse = (mappedTextResponse: MappedText[]): string =>
  mappedTextResponse
    .map((mappedText) => {
      const subtitle = `${mappedText.uuid} `;
      const ruler = "=".repeat(Math.max(0, 80 - subtitle.length));
      return [`${subtitle}${ruler}`, mappedText.text].join("\n");
    })
    .join("\n");

interface WeaviateGenerateMapped extends Function {
  (
    collection: Collection,
    searchText: string,
    prompt: string
  ): Promise<MappedText[]>;
}

/**
 * Generate individual responses for each document found in a Weaviate
 * collection using a search phrase.
 *
 * @param collection
 *   The Weaviate collection to use.
 * @param searchPhrase
 *   The phrase used to find relevant documents within the collection.
 * @param prompt
 *   The prompt used in generating a single response to all documents.
 * @returns
 *   A promise that resolves to a list of generated text responses per document.
 * @throws
 *   If the generation fails.
 * @example
 *   await weaviateGenerateMapped(
 *     collection,
 *     "search phrase",
 *     "Please summarize the document."
 *   );
 */
const weaviateGenerateMapped: WeaviateGenerateMapped = async function (
  collection,
  searchPhrase,
  prompt
) {
  try {
    const config = DEFAULT_WEAVIATE_COLLECTION_SCHEMA.generative;
    const properties = DEFAULT_WEAVIATE_COLLECTION_SCHEMA.properties.map(
      (property) => property.name
    );
    const response = (
      await collection.generate.nearText(
        searchPhrase,
        {
          singlePrompt: `${properties.map(
            (property) => `{${property}}${RECORD_SEPARATOR}`
          )}\n${FILE_SEPARATOR}\n${prompt}`,
          config,
        },
        {
          returnProperties: properties,
          limit: Infinity,
        }
      )
    ).objects.map(({ generative, uuid }) => ({
      text: generative?.text ?? "",
      uuid,
    }));
    console.log(
      [
        "Generated mapped text:",
        "BEGIN MAPPED TEXT >>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>>",
        formatMappedTextResponse(response),
        "END MAPPED TEXT <<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<",
      ].join("\n")
    );
    return response;
  } catch (error) {
    console.error("Error generating mapped text:", error);
    throw error;
  }
};

export default weaviateGenerateMapped;

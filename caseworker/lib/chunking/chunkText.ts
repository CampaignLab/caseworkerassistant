import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";

import { DEFAULT_CHUNK_OVERLAP, DEFAULT_CHUNK_SIZE } from "../constants.ts";

/**
 * Chunk text into smaller pieces.
 *
 * @param text
 *   The text to chunk.
 * @returns
 *   An array of text chunks.
 * @example
 *   await chunkText("This is a long document...");
 *   // ["This...", ...]
 */
async function chunkText(
  text: string,
  chunkOverlap: number = DEFAULT_CHUNK_OVERLAP,
  chunkSize: number = DEFAULT_CHUNK_SIZE
): Promise<string[]> {
  const splitter = new RecursiveCharacterTextSplitter({
    chunkOverlap,
    chunkSize,
    keepSeparator: true,
    // Prioritise sentences, then asides, then paragraph/page transitions.
    separators: [
      ". ",
      "! ",
      "? ",
      "",
      " — ",
      " – ",
      " - ",
      "\n\n",
      "\n",
      "  ",
      " ",
      "",
    ],
  });

  console.info(
    `Splitting text into chunks (size: ${chunkSize}, overlap: ${chunkOverlap})...`
  );

  // TODO: Check if we're able to associate page numbers as metadata here
  const documents = await splitter.createDocuments([text]);
  const chunks = documents.map((document) => {
    return document.pageContent;
  });

  console.info(`Split text into ${chunks.length} chunks`);
  return chunks;
}

/**
 * Strip leading separators, as used by chunkText(), from a string. The
 * `keepSeparator` parameter in `RecursiveCharacterTextSplitter` keeps the
 * separator that split a chunk at the _beginning_ of the next chunk, so this
 * is useful for cleaning up stray punctuation at the beginning of chunks.
 *
 * @param text
 *   The text to strip leading separators from.
 * @returns
 *   The text with leading separators stripped.
 * @example
 *   stripLeadingSeparators(". Hello, world!"); // Hello, world!
 */
function stripLeadingSeparators(text: string): string {
  return text.replace(/^([.!?] | [\—\–\-] )/, "");
}

export default chunkText;
export { stripLeadingSeparators };

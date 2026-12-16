import { OpenAIEmbeddings } from "@langchain/openai";
import tiktoken from "tiktoken";
import type { TiktokenModel } from "tiktoken";

import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  DEFAULT_MAX_TOKENS,
  DEFAULT_SIMILARITY_THRESHOLD,
  DEFAULT_WEAVIATE_COLLECTION_SCHEMA,
} from "../constants.ts";
import { OPENAI_API_KEY } from "../env.ts";
import chunkText, { stripLeadingSeparators } from "./chunkText.ts";

interface SemanticChunk {
  text: string;
  embedding: number[];
  metadata: {
    originalChunksIndexes: number[];
    similarityWithNext?: number;
  };
}

/**
 * Chunk text into semantically meaningful passages.
 *
 * @param text
 *   The text to chunk.
 * @param similarityThreshold
 *   The similarity threshold for merging chunks.
 * @param chunkOverlap
 *   The amount of overlap between chunks, before semantic merging.
 * @param chunkSize
 *   The size of each chunk, before semantic merging.
 * @param chunkMaxTokens
 *   The maximum number of tokens for each chunk.
 * @returns
 *   An array of semantic chunks.
 * @example
 *   await chunkTextSemantic("Some text to chunk.");
 */
async function chunkTextSemantic(
  text: string,
  similarityThreshold: number = DEFAULT_SIMILARITY_THRESHOLD,
  chunkOverlap: number = DEFAULT_CHUNK_OVERLAP,
  chunkSize: number = DEFAULT_CHUNK_SIZE,
  chunkMaxTokens: number = DEFAULT_MAX_TOKENS
): Promise<SemanticChunk[]> {
  const embedder = new OpenAIEmbeddings({
    apiKey: OPENAI_API_KEY,
    model: "text-embedding-3-small",
  });
  const vectorizerModel =
    DEFAULT_WEAVIATE_COLLECTION_SCHEMA.vectorizers.vectorizer.config?.model;
  const encoding = tiktoken.encoding_for_model(
    (vectorizerModel ?? embedder.model) as TiktokenModel
  );

  const normalizedWholeText = normalizeText(text).trim(); // Trim whitespace
  const chunkedTexts = await chunkText(
    normalizedWholeText,
    chunkOverlap,
    chunkSize
  );
  console.info(
    `Merging ${chunkedTexts.length} chunks with a semantic threshold of ${similarityThreshold}...`
  );

  const embeddings = await embedder.embedDocuments(chunkedTexts);

  // Prepare first semantic chunk
  const semanticChunks: SemanticChunk[] = [
    {
      text: stripLeadingSeparators(chunkedTexts[0]),
      embedding: embeddings[0],
      metadata: {
        originalChunksIndexes: [0],
      },
    },
  ];
  // Process all chunks, converting them to semantic chunks by merging chunks
  // where their embeddings are within a threshold
  for (let i = 1; i < chunkedTexts.length; i++) {
    const currentChunk = semanticChunks[semanticChunks.length - 1];

    // Check next chunk
    const nextText = chunkedTexts[i];
    const nextEmbedding = embeddings[i];
    currentChunk.metadata.similarityWithNext = calcCosineSimilarity(
      currentChunk.embedding,
      nextEmbedding
    );

    const combinedText = concatenateWithoutOverlap(
      currentChunk.text,
      nextText,
      chunkOverlap
    );
    const combinedTokens = encoding.encode(combinedText);

    if (combinedTokens.length > chunkMaxTokens) {
      console.warn(
        `Combined chunk ${i} would exceed max tokens (${combinedTokens.length} > ${chunkMaxTokens}), not merging any further`
      );
    } else if (
      currentChunk.metadata.similarityWithNext >= similarityThreshold
    ) {
      // Merge with previous chunk
      const [combinedEmbedding] = await embedder.embedDocuments([combinedText]);
      currentChunk.text = combinedText;
      currentChunk.embedding = combinedEmbedding;
      currentChunk.metadata.originalChunksIndexes.push(i);

      // Check next chunk
      continue;
    }

    // Prepare next semantic chunk to work on
    semanticChunks.push({
      text: stripLeadingSeparators(nextText),
      embedding: nextEmbedding,
      metadata: {
        originalChunksIndexes: [i],
      },
    });
    logIfMergedChunks(currentChunk, semanticChunks.length);
  }

  // Remove values irrelevant to final semantic chunk
  delete semanticChunks[semanticChunks.length - 1].metadata.similarityWithNext;

  logIfMergedChunks(
    semanticChunks[semanticChunks.length - 1],
    semanticChunks.length - 1
  );

  console.info(`Merged into ${semanticChunks.length} semantic chunks`);
  return semanticChunks;
}

/**
 * Concatenate two strings. If the end of the first string overlaps with the
 * start of the second string, the overlapping part is removed stripped.
 *
 * @param left
 *   The left string.
 * @param right
 *   The right string.
 * @param maxOverlapLength
 *   The maximum length of overlap to consider.
 * @returns
 *   The concatenated string.
 * @example
 *   concatenateWithoutOverlap("Hello, wor", "world!"); // "Hello, world!"
 */
export function concatenateWithoutOverlap(
  left: string,
  right: string,
  maxOverlapLength: number = Infinity
): string {
  for (
    let overlapLength = Math.min(maxOverlapLength, left.length, right.length);
    overlapLength > 0;
    overlapLength--
  ) {
    if (left.endsWith(right.slice(0, overlapLength))) {
      return `${left}${right.slice(overlapLength)}`;
    }
  }
  return `${left}${right}`;
}

/**
 * Compute the cosine similarity between two vectors of the same size.
 *
 * @param leftVector
 *   The first vector.
 * @param rightVector
 *   The second vector.
 * @returns
 *   The cosine similarity between the two vectors.
 * @example
 *   calcCosineSimilarity([1, 2, 3], [4, 5, 6]); // 0.9746318461970762
 */
function calcCosineSimilarity(
  leftVector: number[],
  rightVector: number[]
): number {
  let dotProduct = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let i = 0; i < leftVector.length; i++) {
    dotProduct += leftVector[i] * rightVector[i];
    leftNorm += leftVector[i] * leftVector[i];
    rightNorm += rightVector[i] * rightVector[i];
  }

  if (leftNorm === 0 || rightNorm === 0) {
    return 0;
  }
  return dotProduct / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
}

/**
 * Log a message if the current chunk has been merged with others.
 *
 * @param currentChunk
 *   The current chunk being processed.
 * @returns void
 */
function logIfMergedChunks(currentChunk: SemanticChunk, index: number) {
  const chunksIndexes = currentChunk.metadata.originalChunksIndexes;
  if (chunksIndexes.length > 1) {
    const mergedCount = chunksIndexes.length;
    console.info(
      `Merged ${mergedCount} chunks for semantic chunk ${index} (original chunks: ${
        chunksIndexes[0]
      }-${chunksIndexes[mergedCount - 1]})`
    );
  }
}

/**
 * Normalize text by stripping or consolidating characters and applying various
 * transformations.
 *
 * @param text
 *   The text to normalize.
 * @returns
 *   The normalized text.
 * @example
 *   normalizeText("“Hello,   world !”"); // "Hello, world!"
 */
function normalizeText(text: string) {
  return text
    .replace(/\r\n?/g, "\n") // Normalize line endings
    .normalize("NFD") // Normalize to decomposed characters
    .replace(/[\u0300-\u036f]/g, "") // Strip diacritics
    .normalize("NFKC") // Normalize to combined characters
    .replace(/[\x00-\x1F\x7F]/g, "") // Strip non-printable characters
    .replace(/[\u200B-\u200D\uFEFF]/g, "") // Strip zero-width characters
    .replace(/\s+/g, " ") // Collapse whitespace
    .replace(/[“”‟„″‶«»]/g, '"') // Replace variant double quotes with standard double quotes
    .replace(/[`‘’‵‛′´‹›]/g, "'") // Replace variant single quotes with standard single quotes
    .replace(/[‒–—⸺⸻⁓~]/g, "-") // Replace variant dashes with hyphens
    .replace(/(^|\s)[•▪➤➔→](\s)?/g, "$1•$2") // Replace variant bullets with bullets
    .replace(/(^|\s)[▫](\s)?/g, "$1◦$2") // Replace variant white bullets with white bullets
    .replace(/(^|\s)[o]\s/g, " ◦ ") // Replace lone "o"s with white bullets
    .replace(/\s+([,.!?;:])/g, "$1") // Trim whitespace before punctuation
    .replace(/([\(\[\{\<])\s+/g, "$1") // Remove whitespace after opening wrappers
    .replace(/\s+([\)\]\}\>])/g, "$1") // Remove whitespace before closing wrappers
    .replace(/…/g, "...") // Replace ellipses with three periods
    .replace(/([.]){4,}/g, "..."); // Collapse consecutive periods
}

export default chunkTextSemantic;

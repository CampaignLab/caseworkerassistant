import fs from "fs/promises";

import chunkTextSemantic from "../lib/chunking/chunkTextSemantic.ts";
import pdfExtractTextContent from "../lib/pdf/pdfExtractTextContent.ts";
import pdfValidate from "../lib/pdf/pdfValidate.ts";

/**
 * Chunk a policy document.
 *
 * @param documentPath
 *   The file path of the document to chunk.
 * @param [similarityThreshold]
 *   (Optional) The similarity threshold for merging chunks.
 * @param [chunkOverlap]
 *   (Optional) The amount of overlap between chunks.
 * @param [chunkSize]
 *   (Optional) The size of each chunk.
 * @returns
 *   A promise that resolves when the document has been chunked.
 * @example
 *   await chunkDocument("path/to/policy.pdf");
 */
async function chunkDocument(
  documentPath: string,
  similarityThreshold?: number,
  chunkOverlap?: number,
  chunkSize?: number
) {
  const documentContent = (await pdfValidate(documentPath))
    ? await pdfExtractTextContent(documentPath)
    : await fs.readFile(documentPath, "utf-8");

  return chunkTextSemantic(
    documentContent,
    similarityThreshold,
    chunkOverlap,
    chunkSize
  );
}

export default chunkDocument;

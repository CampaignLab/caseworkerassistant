import fs from "fs";

import { getDocument, VerbosityLevel } from "pdfjs-dist";

interface PdfTextContent {
  (pdfPath: string): Promise<string>;
}
interface TextItem {
  str: string;
}

/**
 * Extract text content from a PDF file.
 *
 * @param pdfPath
 *   Path to the PDF file from which text content will be extracted.
 * @returns
 *   A promise that resolves to the extracted text content as a string.
 * @example
 *   await pdfExtractTextContent("document.pdf");
 */
const pdfExtractTextContent: PdfTextContent =  async function (pdfPath) {
  const pdfArrayBuffer = new Uint8Array(fs.readFileSync(pdfPath));
  const pdf = await getDocument({
    data: pdfArrayBuffer,
    verbosity: VerbosityLevel.ERRORS,
  }).promise;

  let pdfTextContent = "";
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const pageText = textContent.items
      .map((item) => (item as TextItem).str || "")
      .join(" ");
    pdfTextContent += `${pageText}\n`;
  }
  return pdfTextContent;
}

export default pdfExtractTextContent;

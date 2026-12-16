import fs from "fs/promises";

interface PdfValidate {
  (pdfPath: string): Promise<boolean>;
}

/**
 * Validate if a file is a PDF by checking its header.
 *
 * @param pdfPath
 *   Path to the PDF file to validate.
 * @returns
 *   A promise that resolves to true if the file is a valid PDF, or false
 *   otherwise.
 * @example
 *   await pdfValidate("document.pdf");
 */
const pdfValidate: PdfValidate = async function (pdfPath: string) {
  // Read the header (first 5 bytes) of passed file
  const handle = await fs.open(pdfPath, "r");
  const header = Buffer.alloc(5);
  await handle.read(header, 0, 5, 0);
  await handle.close();

  // Check if the header matches the PDF magic number
  if (header.toString() === "%PDF-") {
    return true;
  }
  return false;
}

export default pdfValidate;

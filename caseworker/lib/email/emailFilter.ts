/* emailFilter.ts
 *
 * Usage: node --experimental-transform-types lib/email/emailFilter.ts [inputFile] [outputFile]
 *
 * Processes a large email file based on the following criteria:
 * - Split emails by DELIMITER,
 * - If CASEWORKER_TARGET_EMAIL is set, filter emails without it in the "To:" header,
 * - If CASEWORKER_TARGET_LASTNAME is set, filter emails that do not start with
 *   "Dear ... TARGET_LASTNAME".
 */

import { createReadStream, createWriteStream } from "fs";
import { createInterface } from "readline";
import { fileURLToPath } from "url";

import { CASEWORKER_TARGET_EMAIL, CASEWORKER_TARGET_LASTNAME } from "../env.ts";

// Constants for filtering emails CSV
const DELIMITER = "________________________________";
const TARGET_EMAILADDRESS = CASEWORKER_TARGET_EMAIL;
const TARGET_LASTNAME = CASEWORKER_TARGET_LASTNAME;

/**
 * Read emails from a file, split them by DELIMITER, filter them based on preset
 * criteria, and yield each valid email as a string.
 *
 * @param inputFile
 *   Path to the input file containing emails.
 * @returns
 *   An async generator that yields filtered email strings.
 * @example
 *   for await (const email of getFilteredEmails("emails.txt")) {
 *     console.log(email);
 *   }
 */
async function* getFilteredEmails(inputFile: string): AsyncGenerator<string> {
  const emailBuffer: string[] = [];

  // Read the file line by line, split emails by the DELIMITER, and filter them.
  const readline = createInterface({
    input: createReadStream(inputFile),
    crlfDelay: Infinity,
  });
  for await (const line of readline) {
    // If we hit the delimiter, yield the current email buffer as a whole email
    if (line.trim() === DELIMITER) {
      const emailText: string = emailBuffer.join("\n");
      if (emailBuffer.length && isValidEmail(emailText)) {
        yield emailText;
      }
      emailBuffer.length = 0; // Clear the buffer for the next email
    } else {
      // Otherwise, add the line to the current email buffer
      emailBuffer.push(line);
    }
  }

  // Handle a trailing email without the delimiter
  const emailText: string = emailBuffer.join("\n");
  if (emailBuffer.length && isValidEmail(emailText)) {
    yield emailText;
  }
}

/**
 * Check whether an email passes all preset filtering criteria.
 *
 * @param emailText
 *   The text of the email to validate.
 * @returns
 *   True if the email passes all filtering criteria, false otherwise.
 * @example
 *   isValidEmail("To: ...\nDear ...\n...");
 */
function isValidEmail(emailText: string) {
  // Check if email doesn't contain TARGET_EMAILADDRESS in the "To:" header
  if (TARGET_EMAILADDRESS) {
    const toHeaderMatch = emailText.match(/^To:\s*(.+)$/m);
    if (!toHeaderMatch || !toHeaderMatch[1].includes(TARGET_EMAILADDRESS)) {
      return false;
    }
  }

  // Check if email doesn't start with "Dear ... TARGET_LASTNAME"
  if (TARGET_LASTNAME) {
    const greetingMatch = emailText.match(/^Dear(?:\s+\S+){0,2}\s+(.+)\b/m);
    if (!greetingMatch || greetingMatch[1] !== TARGET_LASTNAME) {
      return false;
    }
  }

  return true;
}

/**
 * Process emails within a file, filter them based on preset criteria, and write
 * the filtered emails to an output file, separated by a DELIMITER.
 *
 * @param inputFile
 *   Path to the input file containing emails.
 * @param outputFile
 *   Path to the output file where filtered emails will be written.
 * @returns
 *   A promise that resolves when the processing is complete.
 * @example
 *   await processEmails("emails.txt", "filtered_emails.txt");
 */
async function processEmails(
  inputFile: string,
  outputFile: string
): Promise<void> {
  const writeStream = createWriteStream(outputFile);

  for await (const emailText of getFilteredEmails(inputFile)) {
    writeStream.write(`${emailText}\n${DELIMITER}\n`);
  }
  console.log("Filtered emails written to:", outputFile);

  writeStream.end();
}

// If this script is run directly, process emails in an input file and write
// them to an output file.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [inputFile = "emails.txt", outputFile = "filtered_emails.txt"] =
    process.argv.slice(2);

  try {
    await processEmails(inputFile, outputFile);
  } catch (error) {
    console.error("Error processing emails:", error);
    process.exit(1);
  }
}

export { getFilteredEmails };

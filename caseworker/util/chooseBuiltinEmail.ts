import { existsSync } from "fs";
import readline from "readline/promises";

import { getFilteredEmails } from "../lib/email/emailFilter.ts";
import { CASEWORKER_EMAILS_FILE } from "../lib/env.ts";

/**
 * Interactively prompt the user to select a random email from a local list.
 *
 * The list is an email export kept outside the repository, at
 * CASEWORKER_EMAILS_FILE (default data/casework/emails.csv).
 *
 * @returns
 *   A promise that resolves to the selected email text.
 * @example
 *   await chooseBuiltinEmail();
 */
async function chooseBuiltinEmail() {
  if (!existsSync(CASEWORKER_EMAILS_FILE)) {
    console.error(
      `No email given, and no local example emails at '${CASEWORKER_EMAILS_FILE}'.\n` +
        "Pass an email file, pipe one in, or set CASEWORKER_EMAILS_FILE (see README)."
    );
    return null;
  }

  const emails: string[] = [];
  for await (const email of getFilteredEmails(CASEWORKER_EMAILS_FILE)) {
    emails.push(email);
  }

  const ui = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  let email: string | null = null;
  email: while (!email) {
    const emailIndex = Math.floor(
      Math.random() * (1 - Number.EPSILON) * emails.length
    );
    email = emails.splice(emailIndex, 1)[0];
    console.log("\n" + email + "\n");

    question: while (true) {
      const answer = await ui.question("Use this email? (yes/no/quit) ");
      if (/^ye?s?$/.test(answer)) {
        break email;
      } else if (/^no?$/.test(answer)) {
        email = null;
        continue email;
      } else if (/^qu?i?t?$/.test(answer)) {
        email = null;
        break email;
      } else {
        console.log("Invalid input. Please enter 'yes', 'no', or 'quit'.");
        continue question;
      }
    }
  }

  ui.close();

  return email;
}

export default chooseBuiltinEmail;

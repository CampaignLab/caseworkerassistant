import fs from "fs/promises";

import yargs from "yargs";
import { hideBin } from "yargs/helpers";

import {
  DEFAULT_CHUNK_OVERLAP,
  DEFAULT_CHUNK_SIZE,
  DEFAULT_SIMILARITY_THRESHOLD,
  DEFAULT_WEAVIATE_COLLECTION_SCHEMA,
} from "./lib/constants.ts";
import { inputExists, readInput } from "./lib/stdio.ts";
import weaviateCollectionDelete from "./lib/weaviate/weaviateCollectionDelete.ts";
import weaviateCollectionGetOrCreate from "./lib/weaviate/weaviateCollectionGetOrCreate.ts";
import weaviateGenerateGrouped from "./lib/weaviate/weaviateGenerateGrouped.ts";
import chunkDocument from "./util/chunkDocument.ts";
import chooseBuiltinEmail from "./util/chooseBuiltinEmail.ts";
import retrieveDocumentChunks from "./util/retrieveDocumentChunks.ts";
import storeBuiltinPolicyDocuments from "./util/storeBuiltinPolicyDocuments.ts";
import storePolicyDocuments from "./util/storePolicyDocuments.ts";
import pdfExtractTextContent from "./lib/pdf/pdfExtractTextContent.ts";

const DEFAULT_WEAVIATE_COLLECTION_NAME = DEFAULT_WEAVIATE_COLLECTION_SCHEMA.name;

const options = yargs(hideBin(process.argv))
  .scriptName("caseworker")
  .usage(
    [
      "Usage: $0 [options]",
      "",
      "Generate briefings in response to email inputs, referencing your own documents",
      "stored in a Weaviate database. All system variables can be customized, including",
      "briefing AI prompt and email. Additionally, documents can be added to arbitrary",
      "Weaviate collections.",
      "",
      "If no email is provided, you will be prompted to interactively pick one.",
    ].join("\n")
  )
  .option("chunk", {
    alias: "k",
    type: "boolean",
    description:
      "Chunk a document(s). The document(s) can be provided after the last option or --.",
  })
  .option("chunking-chunk-overlap", {
    type: "number",
    default: DEFAULT_CHUNK_OVERLAP,
    description: "The amount of overlap between chunks during chunking.",
  })
  .option("chunking-chunk-size", {
    type: "number",
    default: DEFAULT_CHUNK_SIZE,
    description: "The size of each chunk during chunking.",
  })
  .option("chunking-similarity-threshold", {
    type: "number",
    default: DEFAULT_SIMILARITY_THRESHOLD,
    description:
      "The similarity threshold for merging chunks during semantic chunking.",
  })
  .option("collection", {
    alias: "c",
    type: "string",
    description:
      "Name of the Weaviate collection to use during generation, ingestion, and other operations.",
    default: DEFAULT_WEAVIATE_COLLECTION_NAME,
  })
  .option("delete-collection", {
    type: "boolean",
    description: "Delete the Weaviate collection.",
  })
  .option("extract-pdf-text", {
    type: "boolean",
    description: "Extract text from a PDF document.",
  })
  .option("generate", {
    alias: "g",
    type: "boolean",
    description:
      "Generate a response using a provided or default prompt and email(s). The email(s) can be provided after the last option or --; if not provided, standard input will be used; if empty, an interactive picker will be used.",
  })
  .option("ingest", {
    alias: "i",
    type: "boolean",
    description:
      "Ingest documents into Weaviate for reference in future generation. The documents must be provided after the last option or --.",
  })
  .option("ingest-builtins", {
    type: "boolean",
    description:
      "Ingest the local policy documents in data/policy into a Weaviate collection.",
  })
  .option("prompt-file", {
    alias: "p",
    type: "string",
    description:
      "Path to a text file containing a custom prompt to use when generating a response.",
  })
  .option("retrieve", {
    alias: "r",
    type: "boolean",
    description:
      "Retrieve stored objects using email(s). The email(s) can be provided after the last option or --; if not provided, standard input will be used; if empty, an interactive picker will be used.",
  })
  .conflicts({
    "chunk": [
      "extract-pdf-text",
      "generate",
      "ingest",
      "ingest-builtins",
      "retrieve",
    ],
    "extract-pdf-text": [
      "chunk",
      "generate",
      "ingest",
      "ingest-builtins",
      "retrieve",
    ],
    "generate": [
      "chunk",
      "extract-pdf-text",
      "ingest",
      "ingest-builtins",
      "retrieve",
    ],
    "ingest": [
      "chunk",
      "extract-pdf-text",
      "generate",
      "ingest-builtins",
      "retrieve",
    ],
    "ingest-builtins": [
      "chunk",
      "extract-pdf-text",
      "generate",
      "ingest",
      "retrieve",
    ],
    "retrieve": [
      "chunk",
      "extract-pdf-text",
      "generate",
      "ingest",
      "ingest-builtins",
    ],
  })
  .help()
  .alias("help", "h")
  .option("help", {
    describe: "Show this message and exit",
  })
  .version(false)
  .example([
    [""],
    [
      "$0 --generate --prompt-file 'my_prompt.txt' -- 'my_email.txt'",
      "Generate a response using a custom prompt, using an email in a file",
    ],
    [""],
    [
      "$0 --ingest --collection MyCollection -- 'my_document.pdf'",
      "Ingest a document in a specific Weaviate collection",
    ],
  ])
  .check((options) => {
    if (Array.isArray(options["collection"])) {
      throw new Error("Only one Weaviate collection allowed.");
    }
    if (options["chunk"]) {
      if (!options._.length) {
        throw new Error("At least one document must be passed for chunking.");
      }
    }
    if (options["ingest"]) {
      if (!options._.length) {
        throw new Error("At least one document must be passed for ingestion.");
      }
    }
    if (Array.isArray(options["prompt-file"])) {
      throw new Error("Only one prompt file allowed.");
    }
    return true;
  })
  .fail((message, error, yargs) => {
    console.error("Error:", error ? error.message : message, "\n");
    console.error(yargs.help());
    process.exit(1);
  })
  .parseSync();

const collectionName = options["collection"]
  ? options["collection"]
  : DEFAULT_WEAVIATE_COLLECTION_NAME;

if (options["delete-collection"]) {
  await weaviateCollectionDelete(collectionName);
}

if (options["chunk"]) {
  for (const document of options._) {
    const chunks = await chunkDocument(
      document as string,
      options["chunking-similarity-threshold"],
      options["chunking-chunk-overlap"],
      options["chunking-chunk-size"]
    );
    chunks.forEach((chunk, index) => {
      const { text, metadata } = chunk;
      console.log({ index, text, metadata });
    });
  }
}

if (options["extract-pdf-text"]) {
  for (const document of options._) {
    const text = await pdfExtractTextContent(document as string);
    console.log(text);
  }
}

if (options["ingest"]) {
  await storePolicyDocuments(collectionName, options._ as string[]);
}

if (options["ingest-builtins"]) {
  await storeBuiltinPolicyDocuments(collectionName);
}

// Handle --generate and --retrieve
if (
  options["generate"] ||
  options["retrieve"] ||
  (!options["chunk"] &&
    !options["extract-pdf-text"] &&
    !options["ingest"] &&
    !options["ingest-builtins"])
) {
  const prompt = options["prompt-file"]
    ? await fs.readFile(options["prompt-file"], "utf-8")
    : await fs.readFile(
        new URL("./data/prompt.md", import.meta.url),
        "utf-8"
      );

  let emails: string[] | null = options._.length
    ? await Promise.all(
        options._.map(
          async (filepath) => await fs.readFile(String(filepath), "utf-8")
        )
      )
    : inputExists
      ? [await readInput()]
      : null;
  if (!emails) {
    const email = await chooseBuiltinEmail();
    if (email) {
      emails = [email];
    }
  }

  if (prompt && emails?.length) {
    // TODO: Check Weaviate collection inventory (generation fails if empty)
    const collection = await weaviateCollectionGetOrCreate(collectionName);
    for (const email of emails) {
      // --generate is the default operation
      if (options["retrieve"]) {
        await retrieveDocumentChunks(collectionName, email);
      } else {
        await weaviateGenerateGrouped(collection, email, prompt + email);
      }
    }
  }
}

# Caseworker

This is the local counterpart to the Casework Assistant, allowing you to
generate briefings in response to email inputs using your own documents hosted
on Weaviate as the knowledge base.

Written by Andrew Steel in andrewleosteel/caseworker and moved into this
repository's `caseworker/` folder in December 2026. The policy briefings and
casework emails it was developed with are not part of this repository: bring
your own (see [Your own data](#your-own-data)).

Unlike the email interface of Casework Assistant, this tool also lets you use
custom prompts when generating responses, and Weaviate collections other than
the centralized default one.

## Preparation

Node.js v22+ is required to run this tool. This can be downloaded from
<https://nodejs.org/en/download>: make sure the version is at least v22, and
also make sure it comes with NPM using NVM:

![](docs/img/download-npm.png)

Then download the ZIP of this whole repository on GitHub:

![](docs/img/download-zip.png)

Extract the contents, then navigate into the `caseworker` folder inside it.
All the commands below are run from that folder.

Open a Windows Terminal window by right-clicking inside the project folder:

![](docs/img/windows-11-menu.png)

If you're on Windows 10, you need to hold *Shift* while right-clicking to see
the option in the menu:

![](docs/img/windows-10-menu.png)

Your organization setting might not allow you to run scripts in a PowerShell.
You can tell you're in PowerShell if the prompt starts with `PS`, like this:

```
PS C:\Users\Myself\Projects\casework-assistant\caseworker>
```

If so, enter a Command Prompt shell by typing `cmd`, then press Enter to
execute the command:

```
PS C:\Users\Myself\Projects\casework-assistant\caseworker> cmd
```

## Setup

Before you can use the tool, you will need to install its dependencies. Use your
shell to execute the following command in the `caseworker` folder (the one
with this `README.md` file inside):

```cmd
npm install
```

NPM will download and install all dependencies in the project folder, under the
`node_modules` folder. You should run this command again every time you download
a new version of this project.

You will also need to create and configure a `.env` file in the `caseworker`
folder. You can do this by copying the `.env.example` file and renaming it to
`.env`. The file will contain all of the necessary keys for the tool to work,
but you will need to fill in their values. Check with the relevant authorities
for this information, and make sure you only transmit these values over a
secure channel.

## Usage

To run the tool, use the `npm start --` command (the first `--` tells NPM that
any following options are to be interpreted by the script we are running, not
NPM itself), followed by the options you want to use (if any):

```cmd
npm start -- [OPTIONS]...
```

### Options

Here are the available options:

- `--generate`:
  Generate a response using one or more email files. Provide the email file(s)
  after all other options or after `--`; you should be able to drag-and-drop the
  file into the CMD window. If no email files are provided, you will be prompted
  to choose a random one from your local email export, if you have one (see
  [Your own data](#your-own-data)).
- `--prompt-file <PATH>`:
  Use a custom prompt for generating responses. Replace `<PATH>` with the actual
  path to a text file containing the prompt; you should be able to drag-and-drop
  the file into the CMD window.
- `--ingest`:
  Add one or more documents (PDF or text) to the Weaviate collection. Provide
  the document(s) after all other options or after `--`; you should be able to drag-and-drop the file into the CMD window.
- `--ingest-builtins`:
  Add every document in your local `data/policy` folder to the Weaviate
  collection. Useful for bootstrapping fresh Weaviate collections (see below).
- `--collection <NAME>`:
  You can use separate Weaviate collections to isolate what information the AI
  has access to when generating a response. Replace `<NAME>` with the name of
  the collection you want to use; if the collection does not already exist, it
  will be created for you. If you don't use this option, the default collection
  `PolicyDocumentChunksMk2` will be used.
- `--help`:
  Display a help message with all available commands and options.

If none of `--generate`, `--ingest`, or `--ingest-builtins` are provided, the
default mode of `--generate` will be used.

### Examples

See all available command line options:

```cmd
npm start -- --help
```

Generate a response with a custom prompt and email:

```cmd
npm start -- --generate --prompt-file 'my_prompt.txt' 'my_email_1.txt'
```

Add multiple documents to a specific Weaviate collection:

```cmd
npm start -- --ingest --collection MyCollection -- 'my_document_1.pdf' 'my_document_2.pdf'
```

Add all your local policy documents to a new Weaviate collection:

```cmd
npm start -- --ingest-builtins --collection NewCollection
```

Interactively choose a random email from your local export to generate a
response to, using the default prompt included with this project:

```cmd
npm start --
```

## Your own data

Two folders are kept out of git (see `.gitignore`), for data you supply:

- `data/policy/`: policy briefing PDFs or text files, read by `--ingest-builtins`.
- `data/casework/`: an email export for the interactive picker. By default the
  picker reads `data/casework/emails.csv`; set `CASEWORKER_EMAILS_FILE` in `.env`
  to use another file. Emails in it are separated by a line of 32 underscores,
  as in an Outlook export. To keep only emails to one inbox, set
  `CASEWORKER_TARGET_EMAIL` (matched in the `To:` header) and
  `CASEWORKER_TARGET_LASTNAME` (matched in the `Dear ...` greeting).

Constituent emails contain personal data. Keep them on your own machine and do
not commit them.

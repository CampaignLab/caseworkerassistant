# Casework assistant

Two tools for constituency casework, built by Campaign Lab:

- **The casework assistant** (this folder): a small web service that takes letters from residents, sorts each into a category, names the public body that handles it, drafts the candidate's reply and sets a date to chase. It was built as a demo for Campaign Lab's campaign simulation exercises, so it works only with invented residents and candidates, and sends nothing.
- **[The caseworker CLI](caseworker/README.md)** (`caseworker/`): a command-line tool that drafts a briefing note in reply to a constituent's email, drawing on your own policy documents stored in a [Weaviate](https://weaviate.io) database. It has its own setup and README.

## The casework assistant

### What it does

A resident writes to a candidate about a local problem, such as damp in a council flat, a cut bus route or fly-tipping. Each case comes back as a document with five sections:

- **The case**: the problem.
- **Who handles it**: the public body, and how to reach it.
- **Reply**: the candidate's reply to the resident.
- **Follow up**: the day to chase and what to ask.
- **For the campaign**: the campaign's angle on the case.

Code and the model split the work:

- **In code:** fourteen fixed categories in [`data/categories.json`](data/categories.json), each with the body that handles it, how to reach that body and how many working days to wait before chasing. Each category has wording for the Vale of Glamorgan, where the demo is set, and a general version for anywhere else (`src/place.ts`). The chase date is counted in working days from the day the case arrived. The reply's greeting and sign-off are added in code too.
- **By the model:** it picks the category from the fixed list, then writes the reply, what to chase and the campaign angle. Any sentence with a number that the case doesn't contain is removed. The campaign angle never includes the resident's name or address.

The routes are general descriptions written for the exercise, not checked contact details.

### Safeguards

- A resident or candidate who matches a listed real person is refused.
- A received date that isn't a real date is refused.
- Nothing is ever sent: every case is marked `sent: false`.

### Inputs and outputs

- **Inputs** ([`schemas/inputs.schema.json`](schemas/inputs.schema.json)):
  - `candidate`: `name` and `area`.
  - `cases`: one to eight, each with `id`, `from` (a name, or "a resident"), `where`, `received` (YYYY-MM-DD) and `problem`, and optionally `channel` and `summary`.
  - Optionally `story`, `party`, `realPeople` and `summary`. `party` defaults to the party the demo scenario uses.
- **Returns** one document per case, in order. A case the model won't draft comes back marked `declined`; a missing case or an empty reply makes the whole response `partial`.
- **Events** while it works: a note on the batch it is handling, a note on what it read, and one `wrote` event per case with its category and whether it is urgent.

See [`fixtures/casework-offline.json`](fixtures/casework-offline.json) for an example request.

### Implementations

| Name | How | Cost | Needs |
|---|---|---|---|
| `minimum-viable` | One Claude call for the whole batch. Set `CLAUDE_MODEL_CASEWORK_ASSISTANT` or `CLAUDE_MODEL` to choose the model. | About $0.05 for four cases | `ANTHROPIC_API_KEY` |
| `offline` | No model: the category from keywords, with a stock reply | Free | Nothing |

### Running it

Needs Node.js 20 or later.

```sh
npm ci
npm run check                                        # type check
npm test
npm run call -- fixtures/casework-offline.json       # no API key needed
ANTHROPIC_API_KEY=… npm run call -- fixtures/live/post-bag.json
npm start                                            # serves POST /, GET /component.json and GET /health
```

`src/kit/` comes from Campaign Lab's component template, and `contracts/schemas/` holds the JSON Schemas that requests and responses are checked against (see [`contracts/PINNED.md`](contracts/PINNED.md)). `npm run kit:pull` and `npm run contracts:pull` refresh them from Campaign Lab's internal repositories, so they only work with access to those.

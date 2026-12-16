// The one model call of the minimum viable implementation (src/kit/claude.ts),
// on this component's models. The casework assistant is the adversary's own machine working its
// candidates' post bag, so it writes on the adversary's model, as the Rumour maker and Post
// commenter do. CLAUDE_MODEL and CLAUDE_FALLBACK_MODEL override it, or
// CLAUDE_MODEL_CASEWORK_ASSISTANT for this component alone.

import { ADVERSARY_FALLBACK_MODEL, ADVERSARY_MODEL, askClaude as claudeOn, modelsFrom } from "./kit/claude.ts";

export type { Answer, Ask } from "./kit/claude.ts";

export const MODELS = modelsFrom({ model: ADVERSARY_MODEL, fallback: ADVERSARY_FALLBACK_MODEL }, process.env, "casework-assistant");

export const askClaude = claudeOn(MODELS, "these remixes");

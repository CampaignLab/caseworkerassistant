import Weaviate from "weaviate-client";
import type { WeaviateClient } from "weaviate-client";

import {
  ANTHROPIC_API_KEY,
  OPENAI_API_KEY,
  WEAVIATE_INSTANCE_API_KEY_READWRITE,
  WEAVIATE_INSTANCE_URL,
} from "../env.ts";

interface WeaviateClientGet extends Function {
  (): Promise<WeaviateClient>;
  client: WeaviateClient | undefined;
}

/**
 * Retrieve a Weaviate client instance, reusing one if it already exists.
 *
 * @returns
 *   A promise that resolves to a Weaviate client instance.
 * @throws
 *   If connecting to the Weaviate instance fails.
 * @example
 *   await weaviateClientGet();
 */
const weaviateClientGet: WeaviateClientGet = async function () {
  if (!weaviateClientGet.client) {
    try {
      weaviateClientGet.client = await Weaviate.connectToWeaviateCloud(
        WEAVIATE_INSTANCE_URL,
        {
          authCredentials: new Weaviate.ApiKey(
            WEAVIATE_INSTANCE_API_KEY_READWRITE
          ),
          headers: {
            "X-Anthropic-Api-Key": ANTHROPIC_API_KEY,
            "X-Anthropic-Baseurl": "https://api.anthropic.com",
            "X-Openai-Api-Key": OPENAI_API_KEY,
          },
          timeout: {
            init: 10000,
            insert: 300000,
            query: 300000,
          },
        }
      );
      console.info("Connected to Weaviate instance:", WEAVIATE_INSTANCE_URL);
    } catch (error) {
      console.error("Error connecting to Weaviate instance:", error);
      throw error;
    }
  }

  return weaviateClientGet.client;
};
weaviateClientGet.client = undefined;

export default weaviateClientGet;

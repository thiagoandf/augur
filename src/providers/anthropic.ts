import Anthropic, { AuthenticationError, CredentialsError, PermissionDeniedError } from "@anthropic-ai/sdk";
import { MAX_TEXT_CHARS } from "../article.ts";
import {
  buildUserText,
  ProviderAuthError,
  storyHeader,
  SYSTEM_PROMPT,
  type SummaryInput,
  type SummaryProvider,
} from "../summarize.ts";

function buildContent(input: SummaryInput): Anthropic.ContentBlockParam[] {
  if (input.article?.kind === "pdf") {
    return [
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: input.article.base64 } },
      { type: "text", text: `${storyHeader(input)}\n\nThe linked PDF is attached above. Summarize it.` },
    ];
  }
  return [{ type: "text", text: buildUserText(input, MAX_TEXT_CHARS) }];
}

async function withAuthErrors<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (error) {
    if (error instanceof CredentialsError || error instanceof AuthenticationError || error instanceof PermissionDeniedError) {
      throw new ProviderAuthError(`Anthropic: ${error.message}`);
    }
    throw error;
  }
}

// With no key, the SDK falls back to ANTHROPIC_AUTH_TOKEN or an `ant auth login` profile.
export function createAnthropicProvider(apiKey: string | null, model: string): SummaryProvider {
  const client = apiKey ? new Anthropic({ apiKey }) : new Anthropic();

  return {
    supportsPdf: true,

    summarize: (input) =>
      withAuthErrors(async () => {
        const response = await client.messages.create({
          model,
          max_tokens: 2048,
          output_config: { effort: "low" },
          system: SYSTEM_PROMPT,
          messages: [{ role: "user", content: buildContent(input) }],
        });
        if (response.stop_reason === "refusal") {
          return { text: null, model: response.model, unavailableReason: "The model declined to summarize this story." };
        }
        const text = response.content
          .flatMap((block) => (block.type === "text" ? [block.text] : []))
          .join("")
          .trim();
        return text
          ? { text, model: response.model }
          : { text: null, model: response.model, unavailableReason: "The model returned an empty summary." };
      }),

    listModels: () =>
      withAuthErrors(async () => {
        const ids: string[] = [];
        for await (const info of client.models.list()) ids.push(info.id);
        return ids;
      }),
  };
}

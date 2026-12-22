import { resolveApiKey, type Provider, type Settings } from "../settings.ts";
import type { SummaryProvider } from "../summarize.ts";
import { createAnthropicProvider } from "./anthropic.ts";
import { createGroqProvider } from "./groq.ts";

export function createProvider(settings: Settings, provider: Provider = settings.provider): SummaryProvider {
  const apiKey = resolveApiKey(settings, provider);
  const { model } = settings[provider];
  return provider === "groq"
    ? createGroqProvider(apiKey, model, settings.groq)
    : createAnthropicProvider(apiKey, model);
}

import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const PROVIDERS = ["anthropic", "groq"] as const;
export type Provider = (typeof PROVIDERS)[number];

export interface ProviderSettings {
  apiKey: string | null;
  model: string;
}

export interface GroqSettings extends ProviderSettings {
  requestsPerMinute: number;
  maxTokensPerRequest: number;
}

export interface Settings {
  provider: Provider;
  anthropic: ProviderSettings;
  groq: GroqSettings;
}

export interface SettingsPatch {
  provider?: Provider;
  anthropic?: Partial<ProviderSettings>;
  groq?: Partial<GroqSettings>;
}

export const DEFAULT_MODELS: Record<Provider, string> = {
  anthropic: "claude-haiku-5-5",
  groq: "openai/gpt-oss-20b",
};

const ENV_KEYS: Record<Provider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  groq: "GROQ_API_KEY",
};

export function defaultSettings(): Settings {
  return {
    provider: "anthropic",
    anthropic: { apiKey: null, model: DEFAULT_MODELS.anthropic },
    groq: { apiKey: null, model: DEFAULT_MODELS.groq, requestsPerMinute: 10, maxTokensPerRequest: 2500 },
  };
}

// A key saved in the dashboard wins over the environment variable.
export function resolveApiKey(settings: Settings, provider: Provider): string | null {
  return settings[provider].apiKey ?? (process.env[ENV_KEYS[provider]] || null);
}

function hint(key: string | null): string | null {
  return key ? `…${key.slice(-4)}` : null;
}

export function publicSettings(settings: Settings) {
  const view = (provider: Provider) => ({
    model: settings[provider].model,
    savedKeyHint: hint(settings[provider].apiKey),
    envKeyPresent: Boolean(process.env[ENV_KEYS[provider]]),
    envKeyName: ENV_KEYS[provider],
  });
  return {
    provider: settings.provider,
    anthropic: view("anthropic"),
    groq: {
      ...view("groq"),
      requestsPerMinute: settings.groq.requestsPerMinute,
      maxTokensPerRequest: settings.groq.maxTokensPerRequest,
    },
  };
}

export class SettingsError extends Error {}

function validString(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new SettingsError(`${field} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new SettingsError(`${field} is too long`);
  if (/\s/.test(trimmed)) throw new SettingsError(`${field} must not contain spaces`);
  return trimmed;
}

function validInt(value: unknown, field: string, min: number, max: number): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < min || n > max) {
    throw new SettingsError(`${field} must be a whole number between ${min} and ${max}`);
  }
  return n;
}

export function applyPatch(current: Settings, patch: unknown): Settings {
  if (typeof patch !== "object" || patch === null) throw new SettingsError("body must be a JSON object");
  const body = patch as Record<string, unknown>;
  const next: Settings = structuredClone(current);

  if (body.provider !== undefined) {
    if (!PROVIDERS.includes(body.provider as Provider)) {
      throw new SettingsError(`provider must be one of ${PROVIDERS.join(", ")}`);
    }
    next.provider = body.provider as Provider;
  }

  for (const provider of PROVIDERS) {
    const section = body[provider];
    if (section === undefined) continue;
    if (typeof section !== "object" || section === null) throw new SettingsError(`${provider} must be an object`);
    const { apiKey, model } = section as Record<string, unknown>;
    if (apiKey !== undefined) {
      const key = apiKey === null ? "" : validString(apiKey, `${provider}.apiKey`, 500);
      next[provider].apiKey = key || null;
    }
    if (model !== undefined) {
      const name = validString(model, `${provider}.model`, 200);
      if (!name) throw new SettingsError(`${provider}.model must not be empty`);
      next[provider].model = name;
    }
  }

  const groq = body.groq as Record<string, unknown> | undefined;
  if (groq?.requestsPerMinute !== undefined) {
    next.groq.requestsPerMinute = validInt(groq.requestsPerMinute, "groq.requestsPerMinute", 1, 1000);
  }
  if (groq?.maxTokensPerRequest !== undefined) {
    next.groq.maxTokensPerRequest = validInt(groq.maxTokensPerRequest, "groq.maxTokensPerRequest", 1500, 200_000);
  }
  return next;
}

export class SettingsStore {
  private readonly file: string;

  constructor(dataDir: string) {
    this.file = path.join(dataDir, "settings.json");
  }

  async load(): Promise<Settings> {
    try {
      const saved = JSON.parse(await readFile(this.file, "utf8")) as SettingsPatch;
      const defaults = defaultSettings();
      return {
        provider: saved.provider ?? defaults.provider,
        anthropic: { ...defaults.anthropic, ...saved.anthropic },
        groq: { ...defaults.groq, ...saved.groq },
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return defaultSettings();
      throw error;
    }
  }

  async save(settings: Settings): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 });
    await rename(tmp, this.file);
    await chmod(this.file, 0o600);
  }
}

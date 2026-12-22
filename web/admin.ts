type Provider = "anthropic" | "groq";

interface ProviderView {
  model: string;
  savedKeyHint: string | null;
  envKeyPresent: boolean;
  envKeyName: string;
}

interface GroqView extends ProviderView {
  requestsPerMinute: number;
  maxTokensPerRequest: number;
}

interface GroqReportedLimits {
  tokensPerMinute: number | null;
  requestsPerDay: number | null;
  requestsRemaining: number | null;
  requestsResetIn: string | null;
  seenAt: string;
}

interface SettingsView {
  provider: Provider;
  anthropic: ProviderView;
  groq: GroqView;
  groqReportedLimits: GroqReportedLimits | null;
}

const PROVIDERS: Provider[] = ["anthropic", "groq"];
const CUSTOM = "__custom__";
const form = document.querySelector<HTMLFormElement>("#settings-form")!;
const message = document.querySelector<HTMLParagraphElement>("#message")!;
const clearButton = document.querySelector<HTMLButtonElement>("#clear-summaries")!;
const groqLimits = document.querySelector<HTMLParagraphElement>("#groq-limits")!;

const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
const modelSelect = (provider: Provider) => form.elements.namedItem(`${provider}-model`) as HTMLSelectElement;
const panel = (provider: Provider) => form.querySelector<HTMLFieldSetElement>(`[data-provider="${provider}"]`)!;
const selectedProvider = () =>
  (form.querySelector<HTMLInputElement>('input[name="provider"]:checked')?.value ?? "anthropic") as Provider;

let current: SettingsView | null = null;
const loadedModels: Record<Provider, string[]> = { anthropic: [], groq: [] };

function say(text: string, isError = false): void {
  message.textContent = text;
  message.classList.toggle("error", isError);
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
  return body;
}

function hasKey(view: ProviderView): boolean {
  return Boolean(view.savedKeyHint || view.envKeyPresent);
}

function keyStatus(view: ProviderView): string {
  if (view.savedKeyHint) return `Saved key ${view.savedKeyHint}. Leave blank to keep it.`;
  if (view.envKeyPresent) return `Using ${view.envKeyName} from the environment.`;
  return "No key yet. Paste one above.";
}

function chosenModel(provider: Provider): string {
  const select = modelSelect(provider);
  return select.value === CUSTOM ? input(`${provider}-model-custom`).value.trim() : select.value;
}

function fillModelSelect(provider: Provider, selected: string): void {
  const select = modelSelect(provider);
  const ids = [...new Set([selected, ...loadedModels[provider]].filter(Boolean))].sort();
  select.replaceChildren(
    ...ids.map((id) => Object.assign(document.createElement("option"), { value: id, textContent: id, selected: id === selected })),
    Object.assign(document.createElement("option"), { value: CUSTOM, textContent: "Other (type a model ID)…" }),
  );
  input(`${provider}-model-custom`).hidden = true;
}

function showProvider(provider: Provider): void {
  for (const p of PROVIDERS) panel(p).hidden = p !== provider;
}

function renderGroqLimits(limits: GroqReportedLimits | null): void {
  if (!limits) {
    groqLimits.textContent = "";
    return;
  }
  const parts = [
    limits.tokensPerMinute !== null ? `${limits.tokensPerMinute.toLocaleString()} tokens/min` : null,
    limits.requestsPerDay !== null ? `${limits.requestsPerDay} requests/day` : null,
    limits.requestsRemaining !== null ? `${limits.requestsRemaining} left today` : null,
  ].filter(Boolean);
  groqLimits.textContent = `Groq reports for your key: ${parts.join(" · ")} (as of ${new Date(limits.seenAt).toLocaleTimeString()}).`;
}

function render(settings: SettingsView): void {
  current = settings;
  for (const radio of form.querySelectorAll<HTMLInputElement>('input[name="provider"]')) {
    radio.checked = radio.value === settings.provider;
  }
  for (const provider of PROVIDERS) {
    const view = settings[provider];
    input(`${provider}-key`).value = "";
    fillModelSelect(provider, view.model);
    panel(provider).querySelector(".key-status")!.textContent = keyStatus(view);
    panel(provider).querySelector<HTMLButtonElement>(".remove-key")!.hidden = !view.savedKeyHint;
  }
  input("groq-rpm").value = String(settings.groq.requestsPerMinute);
  input("groq-max-tokens").value = String(settings.groq.maxTokensPerRequest);
  renderGroqLimits(settings.groqReportedLimits);
  showProvider(settings.provider);
}

async function save(patch: Record<string, unknown>, done: string): Promise<void> {
  try {
    render(await api<SettingsView>("/api/settings", { method: "PUT", body: JSON.stringify(patch) }));
    say(done);
  } catch (error) {
    say(`Couldn't save: ${(error as Error).message}`, true);
  }
}

async function loadModels(provider: Provider, quiet = false): Promise<void> {
  const button = panel(provider).querySelector<HTMLButtonElement>(".load-models")!;
  const typedKey = input(`${provider}-key`).value.trim();
  const keep = chosenModel(provider) || current?.[provider].model || "";
  button.disabled = true;
  if (!quiet) say(`Loading ${provider} models…`);
  try {
    const { models } = await api<{ models: string[] }>("/api/settings/models", {
      method: "POST",
      body: JSON.stringify({ provider, ...(typedKey ? { apiKey: typedKey } : {}) }),
    });
    loadedModels[provider] = models;
    fillModelSelect(provider, keep);
    if (!quiet) say(`Found ${models.length} ${provider} models.`);
  } catch (error) {
    if (!quiet) say(`Couldn't load models: ${(error as Error).message}`, true);
  } finally {
    button.disabled = false;
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  const provider = selectedProvider();
  const patch: Record<string, unknown> = { provider };
  for (const p of PROVIDERS) {
    const key = input(`${p}-key`).value.trim();
    const model = chosenModel(p);
    patch[p] = { ...(model ? { model } : {}), ...(key ? { apiKey: key } : {}) };
  }
  Object.assign(patch.groq as object, {
    requestsPerMinute: Number(input("groq-rpm").value),
    maxTokensPerRequest: Number(input("groq-max-tokens").value),
  });
  void save(patch, "Saved. New summaries will use these settings.");
});

form.addEventListener("change", (event) => {
  const target = event.target as HTMLInputElement | HTMLSelectElement;
  if (target.name === "provider") {
    const provider = target.value as Provider;
    showProvider(provider);
    if (!loadedModels[provider].length && current && hasKey(current[provider])) void loadModels(provider, true);
    return;
  }
  const provider = PROVIDERS.find((p) => target.name === `${p}-model`);
  if (provider) {
    const custom = input(`${provider}-model-custom`);
    custom.hidden = target.value !== CUSTOM;
    if (!custom.hidden) custom.focus();
  }
});

for (const provider of PROVIDERS) {
  panel(provider).querySelector(".remove-key")!.addEventListener("click", () => {
    void save({ [provider]: { apiKey: null } }, `Removed the saved ${provider} key.`);
  });
  panel(provider).querySelector(".load-models")!.addEventListener("click", () => void loadModels(provider));
}

clearButton.addEventListener("click", async () => {
  if (!confirm("Delete all saved summaries and rewrite them with the selected model?")) return;
  clearButton.disabled = true;
  try {
    await api("/api/summaries/clear", { method: "POST" });
    say("Summaries cleared. The stories page will fill in as new ones are written.");
  } catch (error) {
    say(`Couldn't clear summaries: ${(error as Error).message}`, true);
  } finally {
    clearButton.disabled = false;
  }
});

api<SettingsView>("/api/settings")
  .then((settings) => {
    render(settings);
    if (hasKey(settings[settings.provider])) void loadModels(settings.provider, true);
  })
  .catch((error: Error) => say(`Couldn't load settings: ${error.message}`, true));

export {};

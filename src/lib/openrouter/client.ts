// Cliente mínimo de OpenRouter (API compatible con OpenAI).
// https://openrouter.ai/docs/api_reference/overview

const BASE = "https://openrouter.ai/api/v1";

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } }
  | { type: "file"; file: { filename: string; file_data: string } }
  | { type: "input_audio"; input_audio: { data: string; format: string } };

export type ChatMessage =
  | { role: "system"; content: string }
  | { role: "user"; content: string | ChatContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

export type ToolDef = { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } };

export type ChatRequest = {
  model: string;
  fallbacks?: string[];
  messages: ChatMessage[];
  tools?: ToolDef[];
  tool_choice?: "auto" | "none" | { type: "function"; function: { name: string } };
  response_format?: { type: "json_schema"; json_schema: { name: string; strict: boolean; schema: Record<string, unknown> } };
  temperature?: number;
  max_tokens?: number;
  plugins?: Record<string, unknown>[];
  timeoutMs?: number;
};

export type Usage = { prompt_tokens: number; completion_tokens: number; cost?: number };

export type ChatResult = {
  id: string;
  model: string;
  message: { content: string | null; tool_calls?: ToolCall[] };
  finishReason: string | null;
  usage: Usage;
  latencyMs: number;
};

export class OpenRouterError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "OpenRouterError";
  }
}

async function post<T>(apiKey: string, path: string, body: unknown, timeoutMs: number): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "X-OpenRouter-Title": "Agente Ventas WhatsApp",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    throw new OpenRouterError(`OpenRouter no respondió: ${(e as Error).message}`, 0);
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || json.error) {
    const err = (json.error ?? {}) as { message?: string; code?: number };
    throw new OpenRouterError(err.message ?? `HTTP ${res.status}`, res.status);
  }
  return json as T;
}

export async function chat(apiKey: string, req: ChatRequest): Promise<ChatResult> {
  const started = Date.now();
  const { fallbacks, timeoutMs, ...rest } = req;
  const body: Record<string, unknown> = {
    ...rest,
    ...(fallbacks?.length ? { models: [req.model, ...fallbacks.filter((m) => m !== req.model)] } : {}),
    // Nada de lo que conversa el bot se usa para entrenar; y si pedimos tools/json, solo proveedores que los soporten.
    provider: { data_collection: "deny", require_parameters: Boolean(req.tools?.length || req.response_format) },
  };
  type Raw = {
    id: string;
    model: string;
    choices: { message: { content: string | null; tool_calls?: ToolCall[] }; finish_reason: string | null }[];
    usage?: Usage;
  };
  const r = await post<Raw>(apiKey, "/chat/completions", body, timeoutMs ?? 60_000);
  const choice = r.choices?.[0];
  if (!choice) throw new OpenRouterError("Respuesta sin choices", 502);
  return {
    id: r.id,
    model: r.model,
    message: choice.message,
    finishReason: choice.finish_reason,
    usage: r.usage ?? { prompt_tokens: 0, completion_tokens: 0 },
    latencyMs: Date.now() - started,
  };
}

/** Transcripción (STT). `data` en base64 crudo (no data URI). */
export async function transcribe(
  apiKey: string,
  args: { model: string; data: string; format: string; language?: string; prompt?: string },
): Promise<{ text: string; cost?: number; latencyMs: number }> {
  const started = Date.now();
  const r = await post<{ text: string; usage?: { cost?: number } }>(
    apiKey,
    "/audio/transcriptions",
    { model: args.model, input_audio: { data: args.data, format: args.format }, language: args.language ?? "es", prompt: args.prompt },
    120_000,
  );
  return { text: r.text, cost: r.usage?.cost, latencyMs: Date.now() - started };
}

/** JSON estricto: parsea el contenido del asistente. */
export function parseJsonContent<T>(content: string | null): T {
  if (!content) throw new OpenRouterError("Respuesta vacía", 502);
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "");
  return JSON.parse(trimmed) as T;
}

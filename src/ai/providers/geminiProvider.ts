import { fetch as expoFetch } from 'expo/fetch';

import {
  assertOkResponse,
  dispatchAiStreamEvent,
  type AiChatAttachment,
  isAbortError,
  normalizeBaseUrl,
  type AiChatRequest,
  type AiProviderAdapter,
  type AiStreamEvent,
  type AiStreamEventHandler,
} from './base';
import { streamGeminiAgentTurn } from '../../services/agent/transport/geminiAgentAdapter';

interface GeminiModelsResponse {
  models?: Array<{ name?: string }>;
}

interface GeminiEmbeddingResponse {
  embedding?: { values?: number[] };
}

type GeminiChatPart = { text: string } | { inlineData: { data: string; mimeType: string } };

interface GeminiChatContent {
  role: 'model' | 'user';
  parts: GeminiChatPart[];
}

interface GeminiChatRequestBody {
  systemInstruction: { parts: Array<{ text: string }> };
  contents: GeminiChatContent[];
  generationConfig?: { thinkingConfig?: { thinkingBudget: number }; maxOutputTokens?: number; responseMimeType?: string; responseSchema?: Record<string, unknown> };
}

async function emitGeminiTextFromChunk(chunk: unknown, onEvent: AiStreamEventHandler): Promise<void> {
  const candidate = (chunk as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> }).candidates?.[0];
  const usageMetadata = (chunk as { usageMetadata?: unknown }).usageMetadata;
  if (usageMetadata) {
    await dispatchAiStreamEvent(onEvent, { type: 'provider_usage', rawUsage: usageMetadata });
  }
  const text = candidate?.content?.parts?.map((part) => part.text ?? '').join('') ?? '';
  if (text) {
    dispatchAiStreamEvent(onEvent, { type: 'answer_delta', text });
  }
}

async function emitGeminiJsonChunk(rawJson: string, onEvent: AiStreamEventHandler): Promise<void> {
  try {
    await emitGeminiTextFromChunk(JSON.parse(rawJson), onEvent);
  } catch {
    // Incomplete chunks stay buffered before this point; malformed completed chunks are ignored.
  }
}

async function emitCompletedGeminiChunks(buffer: string, onEvent: AiStreamEventHandler): Promise<string> {
  let depth = 0;
  let start = -1;
  let consumed = 0;
  let inString = false;
  let escaped = false;

  for (let index = 0; index < buffer.length; index += 1) {
    const char = buffer[index];
    if (start < 0) {
      if (char === '{') {
        start = index;
        depth = 1;
      } else if (!/\s|,|\[|\]/.test(char)) {
        consumed = index + 1;
      }
      continue;
    }

    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        await emitGeminiJsonChunk(buffer.slice(start, index + 1), onEvent);
        start = -1;
        consumed = index + 1;
      }
    }
  }

  return buffer.slice(start >= 0 ? start : consumed);
}

async function readGeminiStream(response: Response, onEvent: AiStreamEventHandler, signal?: AbortSignal): Promise<void> {
  const body = response.body as unknown as { getReader?: () => { read: () => Promise<{ done: boolean; value?: Uint8Array }> } } | null;
  if (!body?.getReader) {
    const json = await response.json();
    if (signal?.aborted) {
      return;
    }
    const chunks = Array.isArray(json) ? json : [json];
    for (const chunk of chunks) {
      await emitGeminiTextFromChunk(chunk, onEvent);
    }
    return;
  }

  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    if (signal?.aborted) {
      return;
    }
    const { done, value } = await reader.read();
    if (signal?.aborted) {
      return;
    }
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    buffer = await emitCompletedGeminiChunks(buffer, onEvent);
  }
  buffer += decoder.decode();
  const trimmed = buffer.trim();
  if (!trimmed || signal?.aborted) {
    return;
  }
  try {
    const parsed = JSON.parse(trimmed);
    const chunks = Array.isArray(parsed) ? parsed : [parsed];
    for (const chunk of chunks) {
      await emitGeminiTextFromChunk(chunk, onEvent);
    }
  } catch {
    dispatchAiStreamEvent(onEvent, { type: 'answer_delta', text: trimmed });
  }
}

function shouldDisableGeminiThinking(input: AiChatRequest): boolean {
  return Boolean(input.thinkingDisabled && /^gemini-2\.5-flash/i.test(input.modelId));
}

function buildGeminiUserParts(text: string, attachments?: AiChatAttachment[]): GeminiChatPart[] {
  return [
    { text },
    ...(attachments ?? []).map((attachment) => ({
      inlineData: {
        data: attachment.base64Data,
        mimeType: attachment.mimeType,
      },
    })),
  ];
}

export const geminiProvider: AiProviderAdapter = {
  async listModels(input) {
    const response = await expoFetch(`${normalizeBaseUrl(input.baseUrl)}/v1beta/models?key=${encodeURIComponent(input.apiKey)}`, { signal: input.signal });
    await assertOkResponse(response, 'Gemini model list sync failed');
    const json = (await response.json()) as GeminiModelsResponse;
    return (json.models ?? [])
      .map((model) => model.name?.replace(/^models\//, ''))
      .filter((modelId): modelId is string => Boolean(modelId));
  },

  async verifyChatCompletion(input) {
    const response = await expoFetch(
      `${normalizeBaseUrl(input.baseUrl)}/v1beta/models/${encodeURIComponent(input.modelId)}:generateContent?key=${encodeURIComponent(input.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: input.signal,
        body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'ping' }] }] }),
      }
    );
    await assertOkResponse(response, 'Gemini connection failed');
  },

  async streamChat(input: AiChatRequest, onEvent) {
    const requestBody: GeminiChatRequestBody = {
      systemInstruction: { parts: [{ text: input.systemPrompt }] },
      contents: [
        ...input.history.map<GeminiChatContent>((message) => ({
          role: message.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: message.content }],
        })),
        { role: 'user', parts: buildGeminiUserParts(input.userPrompt, input.attachments) },
      ],
    };
    const generationConfig: NonNullable<GeminiChatRequestBody['generationConfig']> = {};
    if (shouldDisableGeminiThinking(input)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
    if (input.maxOutputTokens) generationConfig.maxOutputTokens = input.maxOutputTokens;
    if (input.responseFormat === 'json_object') {
      generationConfig.responseMimeType = 'application/json';
      if (input.responseJsonSchema) generationConfig.responseSchema = input.responseJsonSchema;
    }
    if (Object.keys(generationConfig).length > 0) requestBody.generationConfig = generationConfig;

    try {
      const response = await expoFetch(
        `${normalizeBaseUrl(input.baseUrl)}/v1beta/models/${encodeURIComponent(input.modelId)}:streamGenerateContent?key=${encodeURIComponent(input.apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: input.signal,
          body: JSON.stringify(requestBody),
        }
      );
      await assertOkResponse(response, 'Gemini chat request failed');
      await readGeminiStream(response, onEvent, input.signal);
      if (input.signal?.aborted) {
        return;
      }
      await onEvent({ type: 'completed' });
    } catch (error) {
      if (input.signal?.aborted || isAbortError(error)) {
        return;
      }
      await onEvent({ type: 'error', message: error instanceof Error ? error.message : 'Gemini chat request failed' });
    }
  },

  async streamAgentTurn(input, onEvent) {
    await streamGeminiAgentTurn(input, onEvent);
  },

  async embedText(input) {
    const response = await expoFetch(
      `${normalizeBaseUrl(input.baseUrl)}/v1beta/models/${encodeURIComponent(input.modelId)}:embedContent?key=${encodeURIComponent(input.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: { parts: [{ text: input.text }] },
        }),
      }
    );
    await assertOkResponse(response, 'Gemini embedding request failed');
    const json = (await response.json()) as GeminiEmbeddingResponse;
    return json.embedding?.values?.filter((value): value is number => typeof value === 'number') ?? [];
  },
};

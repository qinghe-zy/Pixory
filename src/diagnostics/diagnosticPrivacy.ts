const SENSITIVE_KEY =
  /^(apiKey|authorization|cookie|setCookie|secret|password|base64|base64Data|prompt|promptText|systemPrompt|userPrompt|content|contentText|reasoning|reasoningText|response|responseBody|filename|fileName|path|uri|localUri|args|arguments|input|output|result|query|url|href|headers|token|accessToken|refreshToken|snippet|body|html|text)$/i;

const SECRET_BEARER_OR_KEY =
  /(Bearer\s+[A-Za-z0-9._~+/=-]+|sk-[A-Za-z0-9_-]{8,}|(?:api[_-]?key|x-goog-api-key)\s*[:=]\s*[^\s&"']*|\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b)/gi;

const SECRET_QUERY_PARAM =
  /([?&](?:key|api[_-]?key|token|access_token|auth|sig|signature)=)[^&\s#"']+/gi;

function sanitizeString(value: string): string {
  return value
    .replace(SECRET_QUERY_PARAM, '$1[REDACTED]')
    .replace(SECRET_BEARER_OR_KEY, '[REDACTED]');
}

function sanitizeValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value && typeof value === 'object') {
    return sanitizeDiagnosticPayload(value as Record<string, unknown>);
  }
  if (typeof value === 'string') return sanitizeString(value);
  return typeof value === 'function' ? undefined : value;
}

export function sanitizeDiagnosticPayload(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const output: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (SENSITIVE_KEY.test(key)) continue;
    const sanitized = sanitizeValue(value);
    if (sanitized !== undefined) output[key] = sanitized;
  }
  return output;
}

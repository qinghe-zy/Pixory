const MAX_WATERMARK_ENTRIES = 64;
const streamingWatermarkByKey = new Map<string, number>();

/**
 * O(1) safe string slicing that guarantees not splitting UTF-16 surrogate pairs (e.g. emoji).
 */
export function fastSafeSlice(text: string, count: number): string {
  if (count <= 0) return '';
  if (count >= text.length) return text;
  const lastCode = text.charCodeAt(count - 1);
  if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
    return text.slice(0, count - 1);
  }
  return text.slice(0, count);
}

export function hasStreamingWatermark(watermarkKey?: string): boolean {
  if (!watermarkKey) return false;
  return streamingWatermarkByKey.has(watermarkKey);
}

export function getStreamingWatermark(watermarkKey?: string): number {
  if (!watermarkKey) return 0;
  return streamingWatermarkByKey.get(watermarkKey) ?? 0;
}

export function setStreamingWatermark(watermarkKey: string | undefined, length: number): void {
  if (!watermarkKey) return;
  const normalized = Math.max(0, Math.floor(length));
  if (streamingWatermarkByKey.has(watermarkKey)) {
    streamingWatermarkByKey.delete(watermarkKey);
  }
  streamingWatermarkByKey.set(watermarkKey, normalized);
  while (streamingWatermarkByKey.size > MAX_WATERMARK_ENTRIES) {
    const oldestKey = streamingWatermarkByKey.keys().next().value;
    if (oldestKey === undefined) break;
    streamingWatermarkByKey.delete(oldestKey);
  }
}

export function advanceStreamingWatermark(watermarkKey: string | undefined, length: number): void {
  if (!watermarkKey) return;
  const current = getStreamingWatermark(watermarkKey);
  const normalized = Math.max(0, Math.floor(length));
  if (normalized > current) {
    setStreamingWatermark(watermarkKey, normalized);
  } else if (streamingWatermarkByKey.has(watermarkKey)) {
    // Refresh recency in LRU map
    setStreamingWatermark(watermarkKey, current);
  }
}

export function clearStreamingWatermark(watermarkKey?: string): void {
  if (!watermarkKey) return;
  streamingWatermarkByKey.delete(watermarkKey);
}

export function resolveInitialStreamingLength(
  rawText: string,
  isStreaming: boolean,
  watermarkKey?: string,
): number {
  if (!isStreaming) {
    return rawText.length;
  }
  if (!watermarkKey) {
    return 0;
  }
  return Math.min(rawText.length, getStreamingWatermark(watermarkKey));
}

export function buildStreamingWatermarkKey(
  identity: {
    space: string;
    threadId: string;
    messageId: string;
    generationId: string;
  },
  lane: 'content' | 'reasoning',
): string {
  return `${identity.space}:${identity.threadId}:${identity.messageId}:${identity.generationId}:${lane}`;
}

export function clearStreamingIdentityWatermarks(
  identity:
    | {
        space: string;
        threadId: string;
        messageId: string;
        generationId: string;
      }
    | null
    | undefined,
): void {
  if (!identity) return;
  clearStreamingWatermark(buildStreamingWatermarkKey(identity, 'content'));
  clearStreamingWatermark(buildStreamingWatermarkKey(identity, 'reasoning'));
}

export function shouldPreserveStreamProgress(params: {
  nextRawText: string;
  previousRawText: string;
  previousVisibleLength: number;
  watermarkKeyChanged: boolean;
}): boolean {
  if (params.watermarkKeyChanged) return false;
  if (params.previousVisibleLength <= 0) return true;
  if (params.nextRawText.length < params.previousVisibleLength) return false;
  const shownPrefix = fastSafeSlice(params.previousRawText, params.previousVisibleLength);
  return params.nextRawText.startsWith(shownPrefix);
}

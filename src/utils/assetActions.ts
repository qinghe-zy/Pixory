import type { AiComposerAttachment } from '../components/ai/AiChatComposer';
import type { ImageListItem } from '../database';

/**
 * Convert selected Pixory library items into AI composer image attachments cleanly.
 */
export function toAiComposerAttachments(
  items: readonly ImageListItem[],
  maxCount = 6,
): AiComposerAttachment[] {
  const result: AiComposerAttachment[] = [];
  for (const item of items) {
    if (item.mediaType !== 'image') {
      continue;
    }
    const uri = item.originalFileUri || item.thumbnailFileUri;
    if (!uri) {
      continue;
    }
    result.push({
      id: `pixory-asset-${item.id}`,
      kind: 'image',
      mimeType: item.mimeType || 'image/jpeg',
      name: item.originalFilename,
      size: item.fileSize,
      uri,
    });
    if (result.length >= maxCount) {
      break;
    }
  }
  return result;
}

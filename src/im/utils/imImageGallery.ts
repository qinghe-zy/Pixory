import { resolveAttachmentKind } from '../../utils/attachmentKind';
import {
  resolveChatGalleryState,
  type ChatGalleryImageItem,
  type ChatImageViewerState,
} from '../../utils/chatImageGallery';
import type { ImMessage } from '../types';

const IM_DOC_TAG_RE = /\[(文档|DOC):\s*([^\]]+)\]/i;

function isHiddenDeliveryStatus(status?: ImMessage['deliveryStatus']): boolean {
  if (!status) return false;
  return status === 'staged' || status === 'expired_ttl' || status.startsWith('cancelled');
}

/**
 * Extracts visible image items from IM chat messages in chronological order.
 */
export function collectImGalleryImages(
  messages: ReadonlyArray<ImMessage>,
): ChatGalleryImageItem[] {
  const items: ChatGalleryImageItem[] = [];
  for (const message of messages) {
    if (isHiddenDeliveryStatus(message.deliveryStatus)) continue;

    if (message.type === 'image' && message.imageUri?.trim()) {
      items.push({
        id: message.id,
        uri: message.imageUri.trim(),
      });
      continue;
    }

    const docMeta = message.metadata?.document || message.metadata?.docInfo;
    const rawDocUri =
      typeof docMeta?.casUri === 'string' && docMeta.casUri.trim()
        ? docMeta.casUri.trim()
        : typeof docMeta?.uri === 'string' && docMeta.uri.trim()
          ? docMeta.uri.trim()
          : typeof docMeta?.documentUri === 'string' && docMeta.documentUri.trim()
            ? docMeta.documentUri.trim()
            : '';
    if (rawDocUri) {
      const title = String(docMeta?.title || docMeta?.name || '');
      if (
        resolveAttachmentKind(docMeta?.mimeType, title, rawDocUri, { includeSvg: true }) === 'image'
      ) {
        items.push({
          id: `${message.id}:doc`,
          uri: rawDocUri,
          title: title || undefined,
        });
        continue;
      }
    }

    const docMatch = (message.content || '').match(IM_DOC_TAG_RE);
    const taggedUri = docMatch?.[2]?.trim();
    if (
      taggedUri &&
      resolveAttachmentKind(undefined, taggedUri, taggedUri, { includeSvg: true }) === 'image'
    ) {
      items.push({
        id: `${message.id}:doc-tag`,
        uri: taggedUri,
        title: taggedUri,
      });
    }
  }
  return items;
}

/**
 * Builds multi-image viewer state for ImImageViewerModal anchored to the tapped IM message/URI.
 */
export function buildImImageViewerState(
  messages: ReadonlyArray<ImMessage>,
  target: { messageId?: string; uri?: string | null; title?: string },
): ChatImageViewerState | null {
  const collected = collectImGalleryImages(messages);
  return resolveChatGalleryState(collected, {
    itemId: target.messageId,
    uri: target.uri,
    title: target.title,
  });
}

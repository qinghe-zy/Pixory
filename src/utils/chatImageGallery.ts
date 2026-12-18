import { resolveAttachmentKind } from './attachmentKind';

export interface ChatGalleryImageItem {
  id: string;
  uri: string;
  title?: string;
}

export interface ChatImageViewerState {
  images: ChatGalleryImageItem[];
  initialIndex: number;
}

export interface ChatAttachmentLike {
  id?: string;
  kind?: string;
  mimeType?: string | null;
  name?: string;
  localUri?: string | null;
}

export interface ChatMessageAttachmentsLike {
  id: string;
  attachments?: ReadonlyArray<ChatAttachmentLike> | null;
}

/**
 * Extracts image items from standard AI chat messages in chronological display order.
 */
export function collectAiChatGalleryImages(
  messages: ReadonlyArray<ChatMessageAttachmentsLike>,
): ChatGalleryImageItem[] {
  const result: ChatGalleryImageItem[] = [];
  for (const message of messages) {
    const attachments = message.attachments;
    if (!attachments || attachments.length === 0) continue;
    for (let i = 0; i < attachments.length; i += 1) {
      const att = attachments[i];
      const uri = att?.localUri?.trim();
      if (!uri) continue;
      const isImage =
        att.kind === 'image' ||
        resolveAttachmentKind(att.mimeType ?? undefined, att.name ?? '', uri, {
          includeSvg: true,
        }) === 'image';
      if (!isImage) continue;
      result.push({
        id: att.id ? `${message.id}:${att.id}` : `${message.id}:att:${i}`,
        uri,
        title: att.name,
      });
    }
  }
  return result;
}

/**
 * Resolves a multi-image viewer state centered on the tapped item (falling back to a
 * single-item gallery if the target URI is outside the collected message stream).
 */
export function resolveChatGalleryState(
  collected: ReadonlyArray<ChatGalleryImageItem>,
  target: { itemId?: string; idSuffix?: string; uri?: string | null; title?: string },
): ChatImageViewerState | null {
  const trimmedUri = target.uri?.trim();
  if (!trimmedUri) return null;

  let foundIndex = -1;
  if (target.itemId) {
    foundIndex = collected.findIndex((item) => item.id === target.itemId);
  }
  if (foundIndex < 0 && target.idSuffix) {
    foundIndex = collected.findIndex((item) => item.id.endsWith(target.idSuffix!));
  }
  if (foundIndex < 0) {
    foundIndex = collected.findIndex((item) => item.uri === trimmedUri);
  }

  if (foundIndex >= 0) {
    return {
      images: [...collected],
      initialIndex: foundIndex,
    };
  }

  return {
    images: [
      {
        id: target.itemId || `single:${trimmedUri}`,
        uri: trimmedUri,
        title: target.title,
      },
    ],
    initialIndex: 0,
  };
}

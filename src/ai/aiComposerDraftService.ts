import * as FileSystem from 'expo-file-system/legacy';

export interface ComposerDraftAttachment {
  id: string;
  kind: 'image' | 'document';
  name: string;
  uri: string;
  mimeType?: string | null;
  size?: number | null;
}

const DRAFTS_DIR = `${FileSystem.documentDirectory}composer_drafts/`;

async function ensureDraftsDir() {
  const info = await FileSystem.getInfoAsync(DRAFTS_DIR);
  if (!info.exists) {
    await FileSystem.makeDirectoryAsync(DRAFTS_DIR, { intermediates: true });
  }
}

export async function getComposerDraft(threadId: string): Promise<string> {
  try {
    const fileUri = `${DRAFTS_DIR}${threadId}.txt`;
    const info = await FileSystem.getInfoAsync(fileUri);
    if (!info.exists) {
      return '';
    }
    return await FileSystem.readAsStringAsync(fileUri);
  } catch (err) {
    console.warn('Failed to read composer draft', err);
    return '';
  }
}

export async function setComposerDraft(threadId: string, text: string): Promise<void> {
  try {
    await ensureDraftsDir();
    const fileUri = `${DRAFTS_DIR}${threadId}.txt`;
    if (!text.trim()) {
      const info = await FileSystem.getInfoAsync(fileUri);
      if (info.exists) {
        await FileSystem.deleteAsync(fileUri, { idempotent: true });
      }
      return;
    }
    await FileSystem.writeAsStringAsync(fileUri, text);
  } catch (err) {
    console.warn('Failed to save composer draft', err);
  }
}

export async function clearComposerDraft(threadId: string): Promise<void> {
  try {
    const fileUri = `${DRAFTS_DIR}${threadId}.txt`;
    const info = await FileSystem.getInfoAsync(fileUri);
    if (info.exists) {
      await FileSystem.deleteAsync(fileUri, { idempotent: true });
    }
  } catch (err) {
    console.warn('Failed to clear composer draft', err);
  }
}

export async function getComposerAttachmentDraft(threadId: string): Promise<ComposerDraftAttachment[]> {
  try {
    const fileUri = `${DRAFTS_DIR}${threadId}.attachments.json`;
    const info = await FileSystem.getInfoAsync(fileUri);
    if (!info.exists) {
      return [];
    }
    const raw = await FileSystem.readAsStringAsync(fileUri);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    const valid: ComposerDraftAttachment[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        (item.kind === 'image' || item.kind === 'document') &&
        typeof item.name === 'string' &&
        typeof item.uri === 'string' &&
        item.uri.length > 0
      ) {
        // Validate local file still exists before restoring draft tile
        if (item.uri.startsWith('file://')) {
          const existsInfo = await FileSystem.getInfoAsync(item.uri).catch(() => ({ exists: false }));
          if (!existsInfo.exists) continue;
        }
        valid.push({
          id: item.id,
          kind: item.kind,
          mimeType: typeof item.mimeType === 'string' ? item.mimeType : null,
          name: item.name,
          size: typeof item.size === 'number' ? item.size : null,
          uri: item.uri,
        });
      }
    }
    return valid;
  } catch (err) {
    console.warn('Failed to read composer attachment draft', err);
    return [];
  }
}

export async function setComposerAttachmentDraft(
  threadId: string,
  attachments: ComposerDraftAttachment[],
): Promise<void> {
  try {
    await ensureDraftsDir();
    const fileUri = `${DRAFTS_DIR}${threadId}.attachments.json`;
    if (!attachments.length) {
      const info = await FileSystem.getInfoAsync(fileUri);
      if (info.exists) {
        await FileSystem.deleteAsync(fileUri, { idempotent: true });
      }
      return;
    }
    await FileSystem.writeAsStringAsync(fileUri, JSON.stringify(attachments));
  } catch (err) {
    console.warn('Failed to save composer attachment draft', err);
  }
}

export async function clearComposerAttachmentDraft(threadId: string): Promise<void> {
  try {
    const fileUri = `${DRAFTS_DIR}${threadId}.attachments.json`;
    const info = await FileSystem.getInfoAsync(fileUri);
    if (info.exists) {
      await FileSystem.deleteAsync(fileUri, { idempotent: true });
    }
  } catch (err) {
    console.warn('Failed to clear composer attachment draft', err);
  }
}

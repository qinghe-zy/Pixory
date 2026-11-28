import type { AgentContentPart, AgentImagePart, AgentMessage } from '../../agent-core';

export interface ImageOffloadOptions {
  keepRecentImages?: number;
}

export interface ImageOffloadResult {
  messages: AgentMessage[];
  offloadedCount: number;
}

function isImagePart(part: AgentContentPart): part is AgentImagePart {
  return part.type === 'image';
}

/**
 * 上下文水位预警时将历史轮次中的旧图片 Base64 降级替换为纯文本占位，
 * 避免重复多轮推演中多张高分辨率图片瞬间撑爆 Context Window。
 */
export function offloadOldestImagesFromMessages(
  messages: ReadonlyArray<AgentMessage>,
  options?: ImageOffloadOptions,
): ImageOffloadResult {
  const keepRecent = Math.max(0, Math.floor(options?.keepRecentImages ?? 1));

  // 1. 搜集所有包含图片的定位 (msgIndex, partIndex)
  const imageLocations: Array<{ msgIdx: number; partIdx: number; part: AgentImagePart }> = [];

  for (let mIdx = 0; mIdx < messages.length; mIdx += 1) {
    const msg = messages[mIdx];
    if (Array.isArray(msg.content)) {
      for (let pIdx = 0; pIdx < msg.content.length; pIdx += 1) {
        const part = msg.content[pIdx];
        if (isImagePart(part)) {
          imageLocations.push({ msgIdx: mIdx, partIdx: pIdx, part });
        }
      }
    }
  }

  if (imageLocations.length <= keepRecent) {
    return {
      messages: [...messages],
      offloadedCount: 0,
    };
  }

  // 2. 需要降级的旧图片数量
  const offloadCount = imageLocations.length - keepRecent;
  const toOffload = new Set(imageLocations.slice(0, offloadCount));

  // 3. 克隆并替换
  let replacedCount = 0;
  const newMessages = messages.map((msg, mIdx) => {
    if (!Array.isArray(msg.content)) {
      return msg;
    }
    let hasChange = false;
    const newContent = msg.content.map((part, pIdx) => {
      if (isImagePart(part)) {
        // 查找是否在待降级集合中
        const match = Array.from(toOffload).find((loc) => loc.msgIdx === mIdx && loc.partIdx === pIdx);
        if (match) {
          hasChange = true;
          replacedCount += 1;
          const label = part.name ? ` "${part.name}"` : '';
          return {
            type: 'text' as const,
            text: `[历史上传图片${label} (${part.mimeType})，已按上下文策略转为纯文本留存]`,
          };
        }
      }
      return part;
    });

    return hasChange ? { ...msg, content: newContent } : msg;
  });

  return {
    messages: newMessages,
    offloadedCount: replacedCount,
  };
}

/**
 * Splits streaming text into paragraph blocks at double-newline boundaries while
 * protecting unclosed fenced code blocks from premature mid-fence splitting.
 */
export function splitStreamingParagraphs(content: string): string[] {
  let fenceCount = 0;
  let lastFenceIndex = -1;
  let pos = content.indexOf('```');
  while (pos !== -1) {
    fenceCount += 1;
    lastFenceIndex = pos;
    pos = content.indexOf('```', pos + 3);
  }
  if (fenceCount % 2 === 1 && lastFenceIndex !== -1) {
    const beforeFence = content.slice(0, lastFenceIndex);
    const fromFence = content.slice(lastFenceIndex);
    const beforeBlocks = beforeFence.split(/\n{2,}/).filter(Boolean);
    if (beforeBlocks.length > 0) {
      return [...beforeBlocks, fromFence];
    }
    return [content];
  }
  const blocks = content.split(/\n{2,}/).filter(Boolean);
  return blocks.length > 0 ? blocks : [''];
}

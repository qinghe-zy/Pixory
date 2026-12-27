import type { ImThreadListItem } from '../types';

export type ImFeedItem = {
  key: string;
  type: 'thread';
  thread: ImThreadListItem;
};

export interface ImFeedResult {
  displayItems: ImFeedItem[];
  foldedList: ImThreadListItem[];
}

function getThreadSortTimestamp(thread: ImThreadListItem): number {
  const timeStr = thread.lastMessageAt || thread.updatedAt;
  if (!timeStr) return 0;
  const parsed = new Date(timeStr).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * 伴侣通讯录会话流构造纯函数
 *
 * 核心业务契约：
 * 1. 过滤掉从列表中隐藏（isHiddenFromList）的会话。
 * 2. 折叠会话（isFolded）统一抽离至 foldedList 折叠池（按最新消息时间倒序），
 *    不再混插到主角色队列中间，由列表底端极简收纳条统一承载。
 * 3. 主队列 displayItems 保持纯粹的角色排布：置顶会话在前，其余按最新消息时间倒序排列。
 */
export function buildImThreadFeed(threads: ImThreadListItem[]): ImFeedResult {
  const visible = threads.filter((t) => !t.isHiddenFromList);
  const foldedList = visible
    .filter((t) => Boolean(t.isFolded))
    .sort((a, b) => getThreadSortTimestamp(b) - getThreadSortTimestamp(a));
  const unfolded = visible.filter((t) => !t.isFolded);

  const pinnedItems = unfolded
    .filter((t) => Boolean(t.isPinned))
    .sort((a, b) => getThreadSortTimestamp(b) - getThreadSortTimestamp(a));
  const unpinnedItems = unfolded
    .filter((t) => !t.isPinned)
    .sort((a, b) => getThreadSortTimestamp(b) - getThreadSortTimestamp(a));

  const displayItems: ImFeedItem[] = [...pinnedItems, ...unpinnedItems].map((t) => ({
    key: t.id,
    type: 'thread',
    thread: t,
  }));

  return {
    displayItems,
    foldedList,
  };
}

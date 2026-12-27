import type {
  BottomTabBarConcreteStyleMode,
  BottomTabBarDampingLevel,
  PixorySpace,
} from '../../database';
import type {
  BottomTabBarSurfaceTone,
  BottomTabBarVisualMode,
  RootTabKey,
} from '../BottomTabBar';

export const TAB_ITEMS: ReadonlyArray<{
  key: RootTabKey;
  label: string;
}> = [
  { key: 'home', label: '首页' },
  { key: 'organize', label: '整理' },
  { key: 'im', label: '伴聊' },
  { key: 'ai', label: '长聊' },
  { key: 'me', label: '我的' },
] as const;

export interface TabBarVariantProps {
  activeTab: RootTabKey;
  onSelectTab: (tab: RootTabKey) => void;
  imUnreadCount?: number;
  onClearAllImUnread?: () => void;
  surfaceTone?: BottomTabBarSurfaceTone;
  visualMode?: BottomTabBarVisualMode;
  fadeMaskColor?: string;
  dominantHex?: string | null;
  space?: PixorySpace;
  /** Sliding damping gear controlling flick-glide and extreme wall-rebound thresholds. */
  dampingLevel?: BottomTabBarDampingLevel;
  /** Preview mode omits device bottom safe-area padding & disables long-press switcher. */
  isPreview?: boolean;
  /** Long-press hold activation on the live bar to summon the quick style switcher. */
  onLongPressBar?: () => void;
  /** Live horizontal delta (dp) streamed when user holds long-press and scrubs horizontally. */
  onLongPressScrubDelta?: (translationX: number) => void;
  /** Invoked when a long-press-and-scrub gesture finishes. */
  onLongPressScrubEnd?: () => void;
  /** Invoked on any direct bar interaction (used to dismiss one-time first-launch press hint). */
  onUserInteract?: () => void;
}

export interface BottomTabBarDampingCatalogItem {
  key: BottomTabBarDampingLevel;
  label: string;
  shortLabel: string;
}

export const BOTTOM_TAB_BAR_DAMPING_CATALOG: readonly BottomTabBarDampingCatalogItem[] = [
  { key: 'low', label: '容易', shortLabel: '容易' },
  { key: 'medium', label: '适中', shortLabel: '适中' },
  { key: 'high', label: '克制', shortLabel: '克制' },
  { key: 'off', label: '关闭', shortLabel: '关闭' },
] as const;

export function getBottomTabBarDampingLabel(level: BottomTabBarDampingLevel): string {
  const found = BOTTOM_TAB_BAR_DAMPING_CATALOG.find((item) => item.key === level);
  return found ? found.label : '克制';
}

export function getNextBottomTabBarDampingLevel(
  current: BottomTabBarDampingLevel,
): BottomTabBarDampingLevel {
  const idx = BOTTOM_TAB_BAR_DAMPING_CATALOG.findIndex((item) => item.key === current);
  const nextIdx = idx >= 0 ? (idx + 1) % BOTTOM_TAB_BAR_DAMPING_CATALOG.length : 2;
  return BOTTOM_TAB_BAR_DAMPING_CATALOG[nextIdx]?.key ?? 'high';
}

export interface BottomTabBarStyleCatalogItem {
  key: BottomTabBarConcreteStyleMode;
  title: string;
  subtitle: string;
}

export const BOTTOM_TAB_BAR_STYLE_CATALOG: readonly BottomTabBarStyleCatalogItem[] = [
  {
    key: 'ink_ribbon',
    title: '墨水丝带（默认）',
    subtitle: '双弹簧拉丝与封面借色',
  },
  {
    key: 'drawer_bookmarks',
    title: '索引书签',
    subtitle: '特种纸卡抽出，刚体碰靠入槽',
  },
  {
    key: 'spotlight_track',
    title: '柔光追踪',
    subtitle: '悬浮灯条随动，单摆光束照亮',
  },
  {
    key: 'vernier_rail',
    title: '精密游标',
    subtitle: '固定槽位高速滑动，咔嗒稳稳锁止',
  },
  {
    key: 'parabolic_droplet',
    title: '轻跃微珠',
    subtitle: '釉面微珠轻跃，落点凹槽承压',
  },
  {
    key: 'liquid_lens',
    title: '液态透镜',
    subtitle: '高透玻璃随动，弯月拉丝微浮',
  },
] as const;

export function getBottomTabBarStyleTitle(style: BottomTabBarConcreteStyleMode): string {
  const found = BOTTOM_TAB_BAR_STYLE_CATALOG.find((item) => item.key === style);
  return found ? found.title.replace('（默认）', '') : '墨水丝带';
}

/**
 * Extra vertical footer scroll clearance required by styles taller than the standard 58dp bar.
 * - `drawer_bookmarks`: 82dp (+24dp for miniature archival card box + pulled stationery tab headroom)
 * - `parabolic_droplet`: 64dp (+6dp bottom-docked fluid horizon with 8.2dp/12.5dp deep crater clearance)
 * - all others: 0dp
 */
export function resolveBottomBarStyleExtraHeight(
  style: BottomTabBarConcreteStyleMode | null | undefined,
): number {
  if (style === 'drawer_bookmarks') return 24;
  if (style === 'parabolic_droplet') return 6;
  return 0;
}

/**
 * 5 distinct high-lightness Japanese-stationery / archival index hues (+10-15% clarity, zero muddy grey).
 */
export const DRAWER_BOOKMARK_LIGHT_CARD_COLORS: readonly string[] = [
  '#D5ECE3', // 首页：薄荷雾绿
  '#FBE5CC', // 整理：淡暖杏
  '#D8E8F8', // 伴聊：晴空雾蓝
  '#F9DAD5', // 长聊：柔珊瑚粉
  '#E3DCF2', // 我的：淡紫雾灰
] as const;

export const DRAWER_BOOKMARK_LIGHT_SIGNET_COLORS: readonly string[] = [
  '#428C74',
  '#C67B39',
  '#4B7EB8',
  '#C25E52',
  '#7360A2',
] as const;

export const DRAWER_BOOKMARK_DARK_CARD_COLORS: readonly string[] = [
  '#1E332C', // 首页：暗薄荷
  '#382A1C', // 整理：暗暖杏
  '#1D2B3B', // 伴聊：暗雾蓝
  '#392221', // 长聊：暗珊瑚
  '#2B2438', // 我的：暗紫雾
] as const;

export const DRAWER_BOOKMARK_DARK_SIGNET_COLORS: readonly string[] = [
  '#7AC7AE',
  '#E5AD72',
  '#84B6E8',
  '#E3948A',
  '#A895D4',
] as const;

export const SHARED_BAR_HEIGHT = 58;
export const SHARED_BAR_RADIUS = 24;
export const SHARED_BAR_MARGIN_X = 14;
export const SHARED_TRACK_PADDING_X = 6;
export const SYSTEM_GESTURE_BOTTOM_EXCLUSION_DP = 12;
export const HORIZONTAL_PAN_MIN_DX_DP = 10;
export const HORIZONTAL_PAN_SLOPE_RATIO = 1.3;
export const SCRUB_PRESS_SUPPRESS_MS = 180;
export const LONG_PRESS_SWITCHER_DURATION_MS = 420;
export const LONG_PRESS_SWITCHER_SCRUB_STEP_DP = 48;

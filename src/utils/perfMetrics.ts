const PERF_ENABLED = typeof __DEV__ !== 'undefined' && __DEV__;

interface TabSwitchWindow {
  targetTab: string;
  startedAt: number;
  rerenderedTabs: Map<string, number>;
  timer: ReturnType<typeof setTimeout> | null;
}

interface ViewerOpenWindow {
  imageId: number;
  syncHero: boolean;
  startedAt: number;
  canvasMountedLogged: boolean;
  firstFrameLogged: boolean;
}

interface PersonalUnlockWindow {
  startedAt: number;
  dbReadyMs: number | null;
  mePaintedLogged: boolean;
}

interface BackNavWindow {
  closingRoute: string;
  startedAt: number;
  queryLabels: string[];
  skeletonScreens: string[];
  timer: ReturnType<typeof setTimeout> | null;
}

let activeTabSwitch: TabSwitchWindow | null = null;
let activeViewerOpen: ViewerOpenWindow | null = null;
let activePersonalUnlock: PersonalUnlockWindow | null = null;
let activeBackNav: BackNavWindow | null = null;

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

export function perfMarkTabSwitchStart(targetTab: string): void {
  if (!PERF_ENABLED) return;
  if (activeTabSwitch?.timer) {
    clearTimeout(activeTabSwitch.timer);
  }
  const windowState: TabSwitchWindow = {
    targetTab,
    startedAt: nowMs(),
    rerenderedTabs: new Map(),
    timer: null,
  };
  activeTabSwitch = windowState;
  windowState.timer = setTimeout(() => {
    if (activeTabSwitch !== windowState) return;
    const summary: Record<string, number> = {};
    for (const [tab, count] of windowState.rerenderedTabs.entries()) {
      summary[tab] = count;
    }
    console.log(
      `[PixoryPerf][TabSwitch] target=${windowState.targetTab} tabRenders=${JSON.stringify(summary)}`,
    );
    activeTabSwitch = null;
  }, 360);
}

export function perfMarkTabSwitchPagerStart(targetTab: string): void {
  if (!PERF_ENABLED || !activeTabSwitch || activeTabSwitch.targetTab !== targetTab) return;
  const delta = (nowMs() - activeTabSwitch.startedAt).toFixed(1);
  console.log(`[PixoryPerf][TabSwitch] target=${targetTab} pagerSpringStart=${delta}ms`);
}

export function perfRecordRootTabRender(tab: string): void {
  if (!PERF_ENABLED || !activeTabSwitch) return;
  activeTabSwitch.rerenderedTabs.set(tab, (activeTabSwitch.rerenderedTabs.get(tab) ?? 0) + 1);
}

export function perfMarkViewerOpenStart(imageId: number, syncHero: boolean): void {
  if (!PERF_ENABLED) return;
  activeViewerOpen = {
    imageId,
    syncHero,
    startedAt: nowMs(),
    canvasMountedLogged: false,
    firstFrameLogged: false,
  };
}

export function perfMarkViewerCanvasMount(imageId: number): void {
  if (!PERF_ENABLED || !activeViewerOpen || activeViewerOpen.imageId !== imageId || activeViewerOpen.canvasMountedLogged) {
    return;
  }
  activeViewerOpen.canvasMountedLogged = true;
  const delta = (nowMs() - activeViewerOpen.startedAt).toFixed(1);
  console.log(
    `[PixoryPerf][ViewerOpen] imageId=${imageId} syncHero=${activeViewerOpen.syncHero} canvasMount=${delta}ms`,
  );
}

export function perfMarkViewerFirstFrame(imageId: number): void {
  if (!PERF_ENABLED || !activeViewerOpen || activeViewerOpen.imageId !== imageId || activeViewerOpen.firstFrameLogged) {
    return;
  }
  activeViewerOpen.firstFrameLogged = true;
  const delta = (nowMs() - activeViewerOpen.startedAt).toFixed(1);
  console.log(
    `[PixoryPerf][ViewerOpen] imageId=${imageId} syncHero=${activeViewerOpen.syncHero} firstFrame=${delta}ms`,
  );
}

export function perfMarkPersonalUnlockStart(): void {
  if (!PERF_ENABLED) return;
  activePersonalUnlock = {
    startedAt: nowMs(),
    dbReadyMs: null,
    mePaintedLogged: false,
  };
}

export function perfMarkPersonalDbReady(): void {
  if (!PERF_ENABLED || !activePersonalUnlock) return;
  activePersonalUnlock.dbReadyMs = nowMs() - activePersonalUnlock.startedAt;
  console.log(
    `[PixoryPerf][PersonalUnlock] initDb=${activePersonalUnlock.dbReadyMs.toFixed(1)}ms`,
  );
}

export function perfMarkPersonalMePainted(): void {
  if (!PERF_ENABLED || !activePersonalUnlock || activePersonalUnlock.mePaintedLogged) return;
  activePersonalUnlock.mePaintedLogged = true;
  const total = nowMs() - activePersonalUnlock.startedAt;
  console.log(
    `[PixoryPerf][PersonalUnlock] meStatsReady=${total.toFixed(1)}ms (initDb=${activePersonalUnlock.dbReadyMs?.toFixed(1) ?? 'n/a'}ms)`,
  );
}

export function perfMarkBackNavStart(closingRoute: string): void {
  if (!PERF_ENABLED) return;
  if (activeBackNav?.timer) {
    clearTimeout(activeBackNav.timer);
  }
  const windowState: BackNavWindow = {
    closingRoute,
    startedAt: nowMs(),
    queryLabels: [],
    skeletonScreens: [],
    timer: null,
  };
  activeBackNav = windowState;
  windowState.timer = setTimeout(() => {
    if (activeBackNav !== windowState) return;
    console.log(
      `[PixoryPerf][BackNav] from=${windowState.closingRoute} queries500ms=${windowState.queryLabels.length} (${windowState.queryLabels.join(',') || 'none'}) skeletons=${windowState.skeletonScreens.length}`,
    );
    activeBackNav = null;
  }, 500);
}

export function perfRecordBackNavQuery(label: string): void {
  if (!PERF_ENABLED || !activeBackNav) return;
  if (nowMs() - activeBackNav.startedAt <= 500) {
    activeBackNav.queryLabels.push(label);
  }
}

export function perfRecordBackNavSkeleton(screenName: string): void {
  if (!PERF_ENABLED || !activeBackNav) return;
  if (nowMs() - activeBackNav.startedAt <= 500) {
    activeBackNav.skeletonScreens.push(screenName);
  }
}

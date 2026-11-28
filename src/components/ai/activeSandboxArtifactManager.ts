/**
 * activeSandboxArtifactManager.ts
 * 全会话物理级单例活跃取景框互斥协调器 (Single Active Viewfinder Coordinator)
 *
 * 核心设计原则：
 * 1. 全会话物理级至多 1 个展开态取景框（即至多 1 个活跃 WebView）。
 * 2. 当任一历史卡片或新消息展开取景框时，协调器自动通知其他展开的取景框收拢复原为轻量小卡片。
 * 3. 严格杜绝在滚动长列表中同时驻留多个活跃 WebView，避免 Android 低端机 GPU 显存与硬件合成器溢出。
 */

type ActiveViewfinderSubscriber = (activeId: string | null) => void;

interface ActiveRegistration {
  key: string;
  token: number;
}

export class ActiveSandboxArtifactManager {
  private current: ActiveRegistration | null = null;
  private nextToken = 1;
  private subscribers = new Set<ActiveViewfinderSubscriber>();

  getActiveId(): string | null {
    return this.current?.key ?? null;
  }

  /**
   * 按稳定业务键 (如 `${messageId}:${artifactIndex}`) + 实例唯一 Token 声明活跃取景框
   * 若注册相同业务键（如流式生成结束组件切换为静态视图），视为平滑接管，不触发收拢广播
   */
  claimActive(key: string): number {
    const token = this.nextToken++;
    const previous = this.current;
    this.current = { key, token };

    if (!previous || previous.key !== key) {
      this.notifySubscribers(key);
    }
    return token;
  }

  /**
   * 卸载或主动收拢时注销活跃占用
   * 仅当 currentToken === myToken 时才真正释放占用，防止后执行的旧实例 cleanup 把新实例清空
   */
  releaseActive(key: string, token: number): void {
    if (this.current && this.current.key === key && this.current.token === token) {
      this.current = null;
      this.notifySubscribers(null);
    }
  }

  /**
   * 兼容旧接口：直接设置 activeId
   */
  setActiveId(id: string | null): void {
    if (id === null) {
      if (this.current !== null) {
        this.current = null;
        this.notifySubscribers(null);
      }
      return;
    }
    this.claimActive(id);
  }

  private notifySubscribers(activeId: string | null): void {
    this.subscribers.forEach((subscriber) => {
      try {
        subscriber(activeId);
      } catch {
        // 忽略异常，确保其他订阅者正常接收
      }
    });
  }

  subscribe(subscriber: ActiveViewfinderSubscriber): () => void {
    this.subscribers.add(subscriber);
    return () => {
      this.subscribers.delete(subscriber);
    };
  }

  reset(): void {
    this.current = null;
    this.subscribers.clear();
  }
}

export const activeSandboxArtifactManager = new ActiveSandboxArtifactManager();

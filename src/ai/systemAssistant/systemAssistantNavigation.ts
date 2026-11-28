import type { SystemNavigationCommand } from './systemAssistantTypes';
import { isIpRequiredSystemRoute } from './systemAssistantRegistry';

export type SystemAssistantNavigationAdapter = {
  createIp?: () => void;
  importImages?: (ipId: number) => void;
  ipDetail?: (ipId: number) => void;
  storage?: () => void;
  trash?: () => void;
  lockPersonal?: () => boolean | void;
  canLockPersonal?: () => boolean;
  global?: (route: string, params: Record<string, string | number>) => void;
};

export function canExecuteSystemNavigation(
  adapter: SystemAssistantNavigationAdapter,
  command: SystemNavigationCommand,
): { ok: true } | { ok: false; reason: string; cancelled?: boolean } {
  if (command.route === 'lock-personal-space') {
    if (!adapter.lockPersonal) return { ok: false, reason: '此操作入口暂不可用。' };
    if (adapter.canLockPersonal && !adapter.canLockPersonal()) {
      return { ok: false, reason: '当前未解锁隐私空间，无需锁定。', cancelled: true };
    }
    return { ok: true };
  }
  if (isIpRequiredSystemRoute(command.route) && !command.ipId) {
    return { ok: false, reason: '请先选择目标 IP。' };
  }
  return { ok: true };
}

export function navigateSystemAssistant(adapter: SystemAssistantNavigationAdapter, command: SystemNavigationCommand): void {
  const required = command.route === 'create-ip' ? adapter.createIp
    : command.route === 'import-images' ? adapter.importImages
    : command.route === 'ip-detail' ? adapter.ipDetail
    : command.route === 'storage-usage' ? adapter.storage
    : command.route === 'trash' ? adapter.trash
    : command.route === 'lock-personal-space' ? adapter.lockPersonal : adapter.global;
  if (!required) throw new Error('此操作入口暂不可用。');
  if (isIpRequiredSystemRoute(command.route) && !command.ipId) {
    throw new Error('请先选择目标 IP。');
  }
  if (command.route === 'lock-personal-space') {
    if (adapter.canLockPersonal && !adapter.canLockPersonal()) {
      throw new Error('当前未解锁隐私空间，无需锁定。');
    }
    const locked = adapter.lockPersonal?.();
    if (locked === false) {
      throw new Error('当前未解锁隐私空间，无需锁定。');
    }
    return;
  }
  if (command.route === 'create-ip') adapter.createIp?.();
  else if (command.route === 'import-images' && command.ipId) adapter.importImages?.(command.ipId);
  else if (command.route === 'ip-detail' && command.ipId) adapter.ipDetail?.(command.ipId);
  else if (command.route === 'storage-usage') adapter.storage?.();
  else if (command.route === 'trash') adapter.trash?.();
  else if (command.route === 'batch-manage-images' && command.ipId) {
    adapter.global?.(command.route, { ipId: command.ipId, source: 'all-images' });
  } else adapter.global?.(command.route, command.ipId ? { ipId: command.ipId } : {});
}

import type { PixorySpace } from '../database';

type ProfileAvatarListener = () => void;

/**
 * Space-scoped monotonic notification channel for profile avatar updates.
 * Stores ZERO URIs or personal metadata in memory so normal/personal space isolation stays strict.
 */
const listenersBySpace: Record<PixorySpace, Set<ProfileAvatarListener>> = {
  normal: new Set(),
  personal: new Set(),
};

const revisionBySpace: Record<PixorySpace, number> = {
  normal: 0,
  personal: 0,
};

export function getProfileAvatarRevision(space: PixorySpace): number {
  return revisionBySpace[space];
}

export function notifyProfileAvatarChanged(space: PixorySpace): void {
  revisionBySpace[space] += 1;
  for (const listener of listenersBySpace[space]) {
    listener();
  }
}

export function subscribeProfileAvatarChanged(
  space: PixorySpace,
  listener: ProfileAvatarListener,
): () => void {
  listenersBySpace[space].add(listener);
  return () => {
    listenersBySpace[space].delete(listener);
  };
}

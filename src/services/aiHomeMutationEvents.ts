import type { PixorySpace } from '../database';
import { registerPersonalSessionCleanup } from './personalSessionCleanup';

export type AiHomeMutationDomain = 'aiThreads' | 'imThreads' | 'roleCards' | 'aiAppearance';

type SpaceMutationVersions = Record<AiHomeMutationDomain, number>;

const mutationVersions: Record<PixorySpace, SpaceMutationVersions> = {
  normal: {
    aiThreads: 0,
    imThreads: 0,
    roleCards: 0,
    aiAppearance: 0,
  },
  personal: {
    aiThreads: 0,
    imThreads: 0,
    roleCards: 0,
    aiAppearance: 0,
  },
};

export function getAiThreadsMutationVersion(space: PixorySpace): number {
  return mutationVersions[space].aiThreads;
}

export function getImThreadsMutationVersion(space: PixorySpace): number {
  return mutationVersions[space].imThreads;
}

export function getRoleCardsMutationVersion(space: PixorySpace): number {
  return mutationVersions[space].roleCards;
}

export function getAiAppearanceMutationVersion(space: PixorySpace): number {
  return mutationVersions[space].aiAppearance;
}

type AiHomeMutationListener = (space: PixorySpace, domain: AiHomeMutationDomain) => void;
const listeners = new Set<AiHomeMutationListener>();

function emitMutation(space: PixorySpace, domain: AiHomeMutationDomain): void {
  listeners.forEach((listener) => {
    try {
      listener(space, domain);
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeAiHomeMutations(listener: AiHomeMutationListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function markAiThreadsMutated(space: PixorySpace): void {
  mutationVersions[space].aiThreads += 1;
  emitMutation(space, 'aiThreads');
}

export function markImThreadsMutated(space: PixorySpace): void {
  mutationVersions[space].imThreads += 1;
  emitMutation(space, 'imThreads');
}

export function markRoleCardsMutated(space: PixorySpace): void {
  mutationVersions[space].roleCards += 1;
  emitMutation(space, 'roleCards');
}

export function markAiAppearanceMutated(space: PixorySpace): void {
  mutationVersions[space].aiAppearance += 1;
  emitMutation(space, 'aiAppearance');
}

export function markAllAiHomeDomainsMutated(space: PixorySpace): void {
  mutationVersions[space].aiThreads += 1;
  mutationVersions[space].imThreads += 1;
  mutationVersions[space].roleCards += 1;
  mutationVersions[space].aiAppearance += 1;
  emitMutation(space, 'aiThreads');
  emitMutation(space, 'imThreads');
  emitMutation(space, 'roleCards');
  emitMutation(space, 'aiAppearance');
}

export function resetPersonalAiHomeMutationVersions(): void {
  mutationVersions.personal.aiThreads = 0;
  mutationVersions.personal.imThreads = 0;
  mutationVersions.personal.roleCards = 0;
  mutationVersions.personal.aiAppearance = 0;
}

registerPersonalSessionCleanup('aiHomeMutationEvents', resetPersonalAiHomeMutationVersions);

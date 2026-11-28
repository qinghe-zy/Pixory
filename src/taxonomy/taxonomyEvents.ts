import type { PixorySpace } from '../database';

export type TaxonomyDomain = 'tags' | 'groups' | 'all';

type TaxonomyListener = (domain: TaxonomyDomain) => void;

const listenersBySpace: Record<PixorySpace, Set<TaxonomyListener>> = {
  normal: new Set(),
  personal: new Set(),
};

export function emitTaxonomyChanged(space: PixorySpace, domain: TaxonomyDomain = 'all'): void {
  const listeners = listenersBySpace[space];
  if (!listeners || listeners.size === 0) {
    return;
  }
  for (const listener of [...listeners]) {
    try {
      listener(domain);
    } catch {
      // Keep event fan-out isolated per subscriber.
    }
  }
}

export function subscribeTaxonomyChanged(
  space: PixorySpace,
  listener: TaxonomyListener
): () => void {
  listenersBySpace[space].add(listener);
  return () => {
    listenersBySpace[space].delete(listener);
  };
}

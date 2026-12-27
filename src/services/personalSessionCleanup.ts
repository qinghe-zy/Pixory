type PersonalSessionCleanupFn = () => void;

const cleanupRegistry = new Map<string, PersonalSessionCleanupFn>();

/**
 * Registers an in-memory Personal-space cache cleaner so locking, background auto-locking,
 * and resetting Personal data purge every module-level cache from a single authoritative exit.
 */
export function registerPersonalSessionCleanup(
  name: string,
  cleanup: PersonalSessionCleanupFn,
): () => void {
  cleanupRegistry.set(name, cleanup);
  return () => {
    if (cleanupRegistry.get(name) === cleanup) {
      cleanupRegistry.delete(name);
    }
  };
}

/**
 * Invokes every registered Personal-space in-memory cache cleaner synchronously.
 * Failures in any single cleaner are isolated so remaining cleaners still execute.
 */
export function clearAllPersonalSessionCaches(): void {
  for (const [name, cleanup] of cleanupRegistry.entries()) {
    try {
      cleanup();
    } catch (error) {
      console.warn(`Pixory personal session cleanup failed for "${name}".`, {
        message: error instanceof Error ? error.message : 'unknown cleanup error',
      });
    }
  }
}

/** @internal Exposed for policy and unit tests. */
export function getRegisteredPersonalSessionCleanupNames(): string[] {
  return [...cleanupRegistry.keys()];
}

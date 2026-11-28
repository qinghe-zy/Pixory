import type { PixorySpace } from '../database';

const activeTasks = new Map<string, Promise<void>>();
const spaceEpochs = new Map<PixorySpace, number>();

function taskKey(space: PixorySpace, threadId: string): string {
  return `${space}:${threadId}`;
}

export function getAiPostReplySpaceEpoch(space: PixorySpace): number {
  return spaceEpochs.get(space) ?? 0;
}

export function invalidateAiPostReplySpace(space: PixorySpace): void {
  spaceEpochs.set(space, getAiPostReplySpaceEpoch(space) + 1);
  const prefix = `${space}:`;
  for (const key of Array.from(activeTasks.keys())) {
    if (key.startsWith(prefix)) {
      activeTasks.delete(key);
    }
  }
}

export function enqueueAiPostReplyTask(
  space: PixorySpace,
  threadId: string,
  run: () => Promise<void>,
): Promise<void> {
  const key = taskKey(space, threadId);
  const scheduledEpoch = getAiPostReplySpaceEpoch(space);
  const previous = activeTasks.get(key) ?? Promise.resolve();
  const task = previous
    .catch(() => undefined)
    .then(async () => {
      if (getAiPostReplySpaceEpoch(space) !== scheduledEpoch) {
        return;
      }
      await run();
    })
    .catch(() => undefined);
  activeTasks.set(key, task);
  void task.finally(() => {
    if (activeTasks.get(key) === task) {
      activeTasks.delete(key);
    }
  });
  return task;
}

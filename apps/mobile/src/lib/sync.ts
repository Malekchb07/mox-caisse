import { enqueueSync, dequeueSync, getSyncQueueSize } from './syncQueue';
import { pushSyncQueue } from './syncApi';

export async function flushSyncQueue(): Promise<void> {
  const items = [];

  while (getSyncQueueSize() > 0) {
    const next = dequeueSync();
    if (next) {
      items.push(next);
    }
  }

  if (items.length === 0) {
    return;
  }

  await pushSyncQueue(items);
}

export function addToSyncQueue(item: Parameters<typeof enqueueSync>[0]): void {
  enqueueSync(item);
}

export type SyncQueueItem = {
  id: string;
  type: 'sale';
  payload: string;
};

const queue: SyncQueueItem[] = [];

export function enqueueSync(item: SyncQueueItem): void {
  queue.push(item);
}

export function dequeueSync(): SyncQueueItem | undefined {
  return queue.shift();
}

export function getSyncQueueSize(): number {
  return queue.length;
}

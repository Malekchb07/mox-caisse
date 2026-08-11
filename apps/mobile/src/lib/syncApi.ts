import { SyncQueueItem } from '@caisse/types';

export async function pushSyncQueue(items: SyncQueueItem[]): Promise<{ accepted: number }> {
  const response = await fetch(`${process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000'}/synchronization/queue`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ items }),
  });

  if (!response.ok) {
    throw new Error('Unable to sync queue');
  }

  return response.json() as Promise<{ accepted: number }>;
}

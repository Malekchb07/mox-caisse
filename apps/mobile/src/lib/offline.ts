import { initDatabase, saveSaleLocally } from './db';
import { enqueueSync, getSyncQueueSize } from './syncQueue';

export function initializeOfflineFlow(): void {
  initDatabase();
}

export function registerSaleOffline(id: string, payload: string): void {
  saveSaleLocally(id, payload);
  enqueueSync({ id, type: 'sale', payload });
}

export function getOfflineStatus(): { queueSize: number } {
  return {
    queueSize: getSyncQueueSize(),
  };
}

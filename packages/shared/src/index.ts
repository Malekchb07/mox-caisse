export const POS_SYSTEM_NAME = 'Caisse POS SaaS';

export function createSyncQueueKey(entity: string, id: string): string {
  return `${entity}:${id}`;
}

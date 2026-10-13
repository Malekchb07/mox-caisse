export const POS_SYSTEM_NAME = 'Caisse POS SaaS';

export function createSyncQueueKey(entity: string, id: string): string {
  return `${entity}:${id}`;
}

// UI primitives - platform-specific implementations live alongside
export * from './components';

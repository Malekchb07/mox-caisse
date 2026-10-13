import type { SessionWorkspace } from '@caisse/types';

export function landingPath(workspace: SessionWorkspace): string {
  if (workspace.landingApp === 'kitchen') {
    return '/kitchen';
  }
  if (workspace.landingApp === 'backoffice') {
    return '/';
  }
  return '/pos';
}

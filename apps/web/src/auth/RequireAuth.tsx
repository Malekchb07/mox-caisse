import type { WorkspaceModule } from '@caisse/types';
import { Navigate } from 'react-router-dom';

import { useAuth, useWorkspace } from './AuthContext';
import { landingPath } from './landing';
import { RegisterProvider } from './RegisterContext';

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { workspace } = useAuth();
  if (!workspace) {
    return <Navigate to="/login" replace />;
  }
  return <RegisterProvider>{children}</RegisterProvider>;
}

export function RequireModule({ module, children }: { module: WorkspaceModule; children: React.ReactNode }) {
  const workspace = useWorkspace();
  if (!workspace.modules.includes(module)) {
    return <Navigate to={landingPath(workspace)} replace />;
  }
  return <>{children}</>;
}

import { createBrowserRouter } from 'react-router-dom';

import { RequireAuth, RequireModule } from './auth/RequireAuth';
import { DashboardPage } from './pages/DashboardPage';
import { KitchenPage } from './pages/KitchenPage';
import { LoginPage } from './pages/LoginPage';
import { PosPage } from './pages/PosPage';
import { WireframePage } from './pages/WireframePage';

export const router = createBrowserRouter([
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/',
    element: <WireframePage />,
  },
  {
    path: '/pos',
    element: (
      <RequireAuth>
        <RequireModule module="pos.floor">
          <PosPage />
        </RequireModule>
      </RequireAuth>
    ),
  },
  {
    path: '/kitchen',
    element: (
      <RequireAuth>
        <RequireModule module="kitchen.display">
          <KitchenPage />
        </RequireModule>
      </RequireAuth>
    ),
  },
  {
    path: '/wireframe',
    element: <WireframePage />,
  },
]);

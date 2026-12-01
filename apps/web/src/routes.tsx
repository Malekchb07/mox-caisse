import { createBrowserRouter } from 'react-router-dom';

import { RequireAuth, RequireModule } from './auth/RequireAuth';
import { DashboardPage } from './pages/DashboardPage';
import { AdminPage } from './pages/AdminPage';
import { KitchenPage } from './pages/KitchenPage';
import { LoginPage } from './pages/LoginPage';
import { PosPage } from './pages/PosPage';
import { OperationsPage } from './pages/OperationsPage';
import { ProductsPage } from './pages/ProductsPage';
import { SalesPage } from './pages/SalesPage';
import { WireframePage } from './pages/WireframePage';

export const router = createBrowserRouter([
  {
    path: '/login',
    element: <LoginPage />,
  },
  {
    path: '/',
    element: (
      <RequireAuth>
        <RequireModule module="backoffice.dashboard">
          <DashboardPage />
        </RequireModule>
      </RequireAuth>
    ),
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
    path: '/products',
    element: (
      <RequireAuth>
        <RequireModule module="catalog.products">
          <ProductsPage />
        </RequireModule>
      </RequireAuth>
    ),
  },
  {
    path: '/sales',
    element: (
      <RequireAuth>
        <RequireModule module="sales.history">
          <SalesPage />
        </RequireModule>
      </RequireAuth>
    ),
  },
  {
    path: '/admin',
    element: (
      <RequireAuth>
        <AdminPage />
      </RequireAuth>
    ),
  },
  {
    path: '/operations',
    element: (
      <RequireAuth>
        <OperationsPage />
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

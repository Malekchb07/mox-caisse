import { createBrowserRouter } from 'react-router-dom';

import { RequireAuth, RequireModule } from './auth/RequireAuth';
import { DashboardPage } from './pages/DashboardPage';
import { FiscalPage } from './pages/FiscalPage';
import { PosSettingsPage } from './pages/PosSettingsPage';
import { StockPage } from './pages/StockPage';
import { TicketPrintPage } from './pages/TicketPrintPage';
import { AdminPage } from './pages/AdminPage';
import { KitchenPage } from './pages/KitchenPage';
import { LoginPage } from './pages/LoginPage';
import { PosPage } from './pages/PosPage';
import { OperationsPage } from './pages/OperationsPage';
import { PurchasesPage } from './pages/PurchasesPage';
import { ProductsPage } from './pages/ProductsPage';
import { ReportsPage } from './pages/ReportsPage';
import { SalesPage } from './pages/SalesPage';
import { LoyaltyPage } from './pages/LoyaltyPage';
import { ConnectionsPage } from './pages/ConnectionsPage';
import { ExploitationPage } from './pages/ExploitationPage';
import { OrdersPage } from './pages/OrdersPage';
import { ShopOrderPage } from './pages/ShopOrderPage';
import { ShopPage } from './pages/ShopPage';
import { SellingPage } from './pages/SellingPage';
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
    path: '/pos-settings',
    element: (
      <RequireAuth>
        <PosSettingsPage />
      </RequireAuth>
    ),
  },
  {
    path: '/reports',
    element: (
      <RequireAuth>
        <ReportsPage />
      </RequireAuth>
    ),
  },
  {
    path: '/stock',
    element: (
      <RequireAuth>
        <StockPage />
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
    path: '/fiscal',
    element: (
      <RequireAuth>
        <FiscalPage />
      </RequireAuth>
    ),
  },
  {
    path: '/tickets/:recordId',
    element: (
      <RequireAuth>
        <TicketPrintPage />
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
    path: '/purchases',
    element: (
      <RequireAuth>
        <PurchasesPage />
      </RequireAuth>
    ),
  },
  {
    path: '/orders',
    element: (
      <RequireAuth>
        <OrdersPage />
      </RequireAuth>
    ),
  },
  {
    path: '/exploitation',
    element: (
      <RequireAuth>
        <ExploitationPage />
      </RequireAuth>
    ),
  },
  {
    path: '/connections',
    element: (
      <RequireAuth>
        <ConnectionsPage />
      </RequireAuth>
    ),
  },
  // Boutique ouverte au public, sans connexion.
  { path: '/boutique/:slug', element: <ShopPage /> },
  { path: '/boutique/:slug/commande/:token', element: <ShopOrderPage /> },
  {
    path: '/loyalty',
    element: (
      <RequireAuth>
        <LoyaltyPage />
      </RequireAuth>
    ),
  },
  {
    path: '/selling',
    element: (
      <RequireAuth>
        <SellingPage />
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

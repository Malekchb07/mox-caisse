import { createBrowserRouter } from 'react-router-dom';

import { DashboardPage } from './pages/DashboardPage';
import { PosPage } from './pages/PosPage';

export const router = createBrowserRouter([
  {
    path: '/',
    element: <DashboardPage />,
  },
  {
    path: '/pos',
    element: <PosPage />,
  },
]);

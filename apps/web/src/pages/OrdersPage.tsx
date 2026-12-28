import type { PaymentMode } from '@caisse/types';
import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { BackofficeLayout } from '../components/BackofficeLayout';
import { CatalogTab } from '../components/orders/CatalogTab';
import { OrdersTab } from '../components/orders/OrdersTab';
import { RunsTab } from '../components/orders/RunsTab';
import type { Shared } from '../components/orders/shared';
import { StoreTab } from '../components/orders/StoreTab';
import { getProducts, Product } from '../lib/api';
import { getOrderSetup, OrderSetup } from '../lib/orders-api';
import { getPosConfig } from '../lib/pos-api';
import { errorMessage } from '../lib/quantity';

const TABS = {
  orders: 'Commandes',
  runs: 'Tournées',
  catalog: 'Articles en ligne',
  store: 'Réglages',
} as const;
type Tab = keyof typeof TABS;

export function OrdersPage() {
  const { token } = useAuth();
  const { user, company } = useWorkspace();
  const isManager = user.roles.some((role) => role === 'owner' || role === 'manager');
  const canWork = isManager || user.roles.some((role) => ['cashier', 'waiter', 'seller'].includes(role));
  const allowed = canWork || user.roles.includes('accountant');
  const [view, setView] = useState<{ tab: Tab; turn: number }>({ tab: 'orders', turn: 0 });
  const [setup, setSetup] = useState<OrderSetup | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [paymentModes, setPaymentModes] = useState<PaymentMode[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const fail = useCallback((failure: unknown) => {
    setError(errorMessage(failure, 'Chargement impossible.'));
  }, []);
  const reloadSetup = useCallback(() => {
    getOrderSetup(token).then(setSetup, fail);
  }, [fail, token]);
  useEffect(() => {
    if (!allowed) return;
    reloadSetup();
    if (!canWork) return;
    getProducts(token).then(setProducts, fail);
    getPosConfig(token).then((config) => setPaymentModes(config.paymentModes), fail);
  }, [allowed, canWork, fail, reloadSetup, token]);

  const run = useCallback(async <T,>(action: () => Promise<T>, success: string): Promise<T | null> => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await action();
      setNotice(success);
      return result;
    } catch (failure) {
      setError(errorMessage(failure, 'L’opération a échoué.'));
      return null;
    } finally {
      setSaving(false);
    }
  }, []);

  if (!allowed) return <Navigate to="/" replace />;
  const open = (tab: Tab) => {
    setError('');
    setNotice('');
    setView((current) => ({ tab, turn: current.turn + 1 }));
  };
  const tabs = (Object.keys(TABS) as Tab[]).filter((tab) => isManager || tab === 'orders' || tab === 'runs');
  const shared: Omit<Shared, 'setup'> = {
    token, shop: company.name, canWork, isManager, reloadSetup, products, paymentModes, saving, run, fail,
  };
  return (
    <BackofficeLayout>
      <div className="page-heading purchase-heading">
        <div>
          <p className="eyebrow">Activité</p>
          <h1>Commandes</h1>
        </div>
        <div className="filter-tabs purchase-tabs" role="tablist">
          {tabs.map((tab) => (
            <button key={tab} type="button" role="tab" aria-selected={view.tab === tab} className={view.tab === tab ? 'selected' : ''} onClick={() => open(tab)}>
              {TABS[tab]}
            </button>
          ))}
        </div>
      </div>
      {error ? <div role="alert" className="notice error-notice">{error}</div> : null}
      {notice ? <div role="status" className="notice">✓ {notice}</div> : null}
      {setup === null ? (
        error ? null : <p className="muted">Chargement…</p>
      ) : (
        <div key={view.turn}>
          {view.tab === 'orders' ? <OrdersTab {...shared} setup={setup} /> : null}
          {view.tab === 'runs' ? <RunsTab {...shared} setup={setup} /> : null}
          {view.tab === 'catalog' ? <CatalogTab {...shared} setup={setup} /> : null}
          {view.tab === 'store' ? <StoreTab {...shared} setup={setup} /> : null}
        </div>
      )}
    </BackofficeLayout>
  );
}

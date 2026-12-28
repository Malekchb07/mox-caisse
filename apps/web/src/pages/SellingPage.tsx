import type { CustomerAccountView } from '@caisse/types';
import { useCallback, useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { BackofficeLayout } from '../components/BackofficeLayout';
import { CustomersTab } from '../components/selling/CustomersTab';
import { DocumentsTab } from '../components/selling/DocumentsTab';
import { PaymentsTab } from '../components/selling/PaymentsTab';
import { ScheduleTab } from '../components/selling/ScheduleTab';
import type { Shared, TicketToInvoice } from '../components/selling/shared';
import { VatTab } from '../components/selling/VatTab';
import { getProducts, Product } from '../lib/api';
import { errorMessage } from '../lib/quantity';
import { getCustomers } from '../lib/selling-api';
import { getWarehouses, Warehouse } from '../lib/stock-api';

const TABS = {
  documents: 'Pièces',
  customers: 'Clients',
  payments: 'Règlements',
  schedule: 'Échéancier',
  vat: 'TVA',
} as const;
type Tab = keyof typeof TABS;

export function SellingPage() {
  const { token } = useAuth();
  const { user } = useWorkspace();
  const ticket = (useLocation().state as { ticket?: TicketToInvoice } | null)?.ticket ?? null;
  const canEdit = user.roles.some((role) => role === 'owner' || role === 'manager');
  const allowed = canEdit || user.roles.includes('accountant');
  // `turn` change à chaque clic sur un onglet : il rouvre alors sa liste.
  const [view, setView] = useState<{ tab: Tab; turn: number; paying: number | '' }>({
    tab: 'documents', turn: 0, paying: '',
  });
  const [customers, setCustomers] = useState<CustomerAccountView[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const fail = useCallback((failure: unknown) => {
    setError(errorMessage(failure, 'Chargement impossible.'));
  }, []);
  const loadCustomers = useCallback(() => getCustomers(token).then(setCustomers, fail), [fail, token]);
  useEffect(() => {
    if (!allowed) return;
    void loadCustomers();
    if (!canEdit) return;
    getProducts(token).then(setProducts, fail);
    getWarehouses(token).then(setWarehouses, fail);
  }, [allowed, canEdit, fail, loadCustomers, token]);

  const run = useCallback(
    async <T,>(action: () => Promise<T>, success: string): Promise<T | null> => {
      setSaving(true);
      setError('');
      setNotice('');
      try {
        const result = await action();
        setNotice(success);
        await loadCustomers();
        return result;
      } catch (failure) {
        setError(errorMessage(failure, 'L’opération a échoué.'));
        return null;
      } finally {
        setSaving(false);
      }
    },
    [loadCustomers],
  );

  if (!allowed) return <Navigate to="/" replace />;
  const open = (tab: Tab, paying: number | '' = '') => {
    setError('');
    setNotice('');
    setView((current) => ({ tab, turn: current.turn + 1, paying }));
  };
  const shared: Shared = {
    token, canEdit, products, warehouses, saving, run, fail, customers: customers ?? [],
  };
  return (
    <BackofficeLayout>
      <div className="page-heading purchase-heading">
        <div>
          <p className="eyebrow">Gestion</p>
          <h1>Clients et factures</h1>
        </div>
        <div className="filter-tabs purchase-tabs" role="tablist">
          {(Object.keys(TABS) as Tab[]).map((tab) => (
            <button key={tab} type="button" role="tab" aria-selected={view.tab === tab} className={view.tab === tab ? 'selected' : ''} onClick={() => open(tab)}>
              {TABS[tab]}
            </button>
          ))}
        </div>
      </div>
      {error ? <div role="alert" className="notice error-notice no-print">{error}</div> : null}
      {notice ? <div role="status" className="notice no-print">✓ {notice}</div> : null}
      {customers === null ? (
        <p className="muted">Chargement…</p>
      ) : (
        <div key={view.turn}>
          {view.tab === 'documents' ? (
            <DocumentsTab {...shared} ticket={view.turn === 0 && canEdit ? ticket : null} onPay={(customerId) => open('payments', customerId)} />
          ) : null}
          {view.tab === 'customers' ? <CustomersTab {...shared} /> : null}
          {view.tab === 'payments' ? <PaymentsTab {...shared} paying={view.paying} /> : null}
          {view.tab === 'schedule' ? <ScheduleTab {...shared} /> : null}
          {view.tab === 'vat' ? <VatTab {...shared} /> : null}
        </div>
      )}
    </BackofficeLayout>
  );
}

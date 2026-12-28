import type { SupplierView } from '@caisse/types';
import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { BackofficeLayout } from '../components/BackofficeLayout';
import { DocumentsTab } from '../components/purchases/DocumentsTab';
import { ExpensesTab } from '../components/purchases/ExpensesTab';
import { PaymentsTab } from '../components/purchases/PaymentsTab';
import { ScheduleTab } from '../components/purchases/ScheduleTab';
import type { Shared } from '../components/purchases/shared';
import { SuppliersTab } from '../components/purchases/SuppliersTab';
import { WithholdingTab } from '../components/purchases/WithholdingTab';
import { getProducts, Product } from '../lib/api';
import { getSuppliers } from '../lib/purchases-api';
import { errorMessage } from '../lib/quantity';
import { getWarehouses, Warehouse } from '../lib/stock-api';

const TABS = {
  documents: 'Pièces',
  suppliers: 'Fournisseurs',
  payments: 'Règlements',
  schedule: 'Échéancier',
  expenses: 'Dépenses',
  withholding: 'Retenue et TVA',
} as const;
type Tab = keyof typeof TABS;

export function PurchasesPage() {
  const { token } = useAuth();
  const { user } = useWorkspace();
  const canEdit = user.roles.some((role) => role === 'owner' || role === 'manager');
  const allowed = canEdit || user.roles.includes('accountant');
  // `turn` change à chaque clic sur un onglet : il rouvre alors sa liste.
  const [view, setView] = useState<{ tab: Tab; turn: number; payingSupplier: string }>({
    tab: 'documents', turn: 0, payingSupplier: '',
  });
  const [suppliers, setSuppliers] = useState<SupplierView[] | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const fail = useCallback((failure: unknown) => {
    setError(errorMessage(failure, 'Chargement impossible.'));
  }, []);
  const loadSuppliers = useCallback(() => getSuppliers(token).then(setSuppliers, fail), [fail, token]);
  useEffect(() => {
    if (!allowed) return;
    void loadSuppliers();
    if (!canEdit) return;
    getProducts(token).then(setProducts, fail);
    getWarehouses(token).then(setWarehouses, fail);
  }, [allowed, canEdit, fail, loadSuppliers, token]);

  const run = useCallback(
    async <T,>(action: () => Promise<T>, success: string): Promise<T | null> => {
      setSaving(true);
      setError('');
      setNotice('');
      try {
        const result = await action();
        setNotice(success);
        await loadSuppliers();
        return result;
      } catch (failure) {
        setError(errorMessage(failure, 'L’opération a échoué.'));
        return null;
      } finally {
        setSaving(false);
      }
    },
    [loadSuppliers],
  );

  if (!allowed) return <Navigate to="/" replace />;
  const open = (tab: Tab, payingSupplier = '') => {
    setError('');
    setNotice('');
    setView((current) => ({ tab, turn: current.turn + 1, payingSupplier }));
  };
  const shared: Shared = {
    token, canEdit, products, warehouses, saving, run, fail, suppliers: suppliers ?? [],
  };
  return (
    <BackofficeLayout>
      <div className="page-heading purchase-heading">
        <div>
          <p className="eyebrow">Gestion</p>
          <h1>Achats et fournisseurs</h1>
        </div>
        <div className="filter-tabs purchase-tabs" role="tablist">
          {(Object.keys(TABS) as Tab[]).map((tab) => (
            <button key={tab} type="button" role="tab" aria-selected={view.tab === tab} className={view.tab === tab ? 'selected' : ''} onClick={() => open(tab)}>
              {TABS[tab]}
            </button>
          ))}
        </div>
      </div>
      {error ? <div role="alert" className="notice error-notice">{error}</div> : null}
      {notice ? <div role="status" className="notice no-print">✓ {notice}</div> : null}
      {suppliers === null ? (
        <p className="muted">Chargement…</p>
      ) : (
        <div key={view.turn}>
          {view.tab === 'documents' ? <DocumentsTab {...shared} onPay={(supplierId) => open('payments', supplierId)} /> : null}
          {view.tab === 'suppliers' ? <SuppliersTab {...shared} /> : null}
          {view.tab === 'payments' ? <PaymentsTab {...shared} payingSupplier={view.payingSupplier} /> : null}
          {view.tab === 'schedule' ? <ScheduleTab {...shared} /> : null}
          {view.tab === 'expenses' ? <ExpensesTab {...shared} /> : null}
          {view.tab === 'withholding' ? <WithholdingTab {...shared} /> : null}
        </div>
      )}
    </BackofficeLayout>
  );
}

import type { CustomerAccountView, LoyaltyProgram } from '@caisse/types';
import { useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { BackofficeLayout } from '../components/BackofficeLayout';
import { MembersTab } from '../components/loyalty/MembersTab';
import { NoticesTab } from '../components/loyalty/NoticesTab';
import { ProgramTab } from '../components/loyalty/ProgramTab';
import type { Shared } from '../components/loyalty/shared';
import { SubscriptionsTab } from '../components/loyalty/SubscriptionsTab';
import { VouchersTab } from '../components/loyalty/VouchersTab';
import { getProducts, Product } from '../lib/api';
import { getLoyaltyProgram } from '../lib/loyalty-api';
import { errorMessage } from '../lib/quantity';
import { getCustomers } from '../lib/selling-api';

const TABS = {
  members: 'Clients fidèles',
  vouchers: 'Bons d’achat',
  subscriptions: 'Abonnements',
  notices: 'À prévenir',
  program: 'Réglages',
} as const;
type Tab = keyof typeof TABS;

export function LoyaltyPage() {
  const { token } = useAuth();
  const { user, company } = useWorkspace();
  const isOwner = user.roles.includes('owner');
  const canEdit = isOwner || user.roles.includes('manager');
  const allowed = canEdit || user.roles.includes('accountant');
  const [view, setView] = useState<{ tab: Tab; turn: number }>({ tab: 'members', turn: 0 });
  const [program, setProgram] = useState<LoyaltyProgram | null>(null);
  const [customers, setCustomers] = useState<CustomerAccountView[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const fail = useCallback((failure: unknown) => {
    setError(errorMessage(failure, 'Chargement impossible.'));
  }, []);
  useEffect(() => {
    if (!allowed) return;
    getLoyaltyProgram(token).then(setProgram, fail);
    getCustomers(token).then(setCustomers, fail);
    if (canEdit) getProducts(token).then(setProducts, fail);
  }, [allowed, canEdit, fail, token]);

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
  const tabs = (Object.keys(TABS) as Tab[]).filter((tab) => canEdit || tab !== 'notices');
  const shared: Omit<Shared, 'program'> = {
    token, shop: company.name, canEdit, isOwner, setProgram, customers, products, saving, run, fail,
  };
  return (
    <BackofficeLayout>
      <div className="page-heading purchase-heading">
        <div>
          <p className="eyebrow">Gestion</p>
          <h1>Fidélité</h1>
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
      {program === null ? (
        error ? null : <p className="muted">Chargement…</p>
      ) : (
        <div key={view.turn}>
          {view.tab === 'members' ? <MembersTab {...shared} program={program} /> : null}
          {view.tab === 'vouchers' ? <VouchersTab {...shared} program={program} /> : null}
          {view.tab === 'subscriptions' ? <SubscriptionsTab {...shared} program={program} /> : null}
          {view.tab === 'notices' ? <NoticesTab {...shared} program={program} /> : null}
          {view.tab === 'program' ? <ProgramTab {...shared} program={program} /> : null}
        </div>
      )}
    </BackofficeLayout>
  );
}

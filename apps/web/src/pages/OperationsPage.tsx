import { useRegisters } from '../auth/RegisterContext';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { BackofficeLayout } from '../components/BackofficeLayout';
import { useAuth, useWorkspace } from '../auth/AuthContext';
import {
  CashSession,
  createCashMovement,
  getCashSessions,
  getCurrentCashSession,
  openCashSession,
} from '../lib/api';
import { DrawerClosing, SafePanel } from '../components/DrawerPanels';

const money = new Intl.NumberFormat('fr-TN', {
  style: 'currency',
  currency: 'TND',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const dateTime = new Intl.DateTimeFormat('fr-TN', { dateStyle: 'medium', timeStyle: 'short' });

export function OperationsPage() {
  const { token } = useAuth();
  const workspace = useWorkspace();
  const isManager = workspace.user.roles.some((role) => ['manager', 'owner'].includes(role));
  const [session, setSession] = useState<CashSession | null>(null);
  const [sessionHistory, setSessionHistory] = useState<CashSession[]>([]);
  const [openingFloat, setOpeningFloat] = useState('0');
  const [movementType, setMovementType] = useState<'cash_in' | 'cash_out'>('cash_in');
  const [movementAmount, setMovementAmount] = useState('');
  const [movementReason, setMovementReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { current: register, activeRegisters } = useRegisters();
  // Avec plusieurs caisses, le tiroir affiché est celui de la caisse de ce poste.
  const registerMissing = activeRegisters.length > 1 && !register;
  const registerId = register?.id ?? null;
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [current, sessions] = await Promise.all([
        registerMissing ? Promise.resolve(null) : getCurrentCashSession(token),
        getCashSessions(token),
      ]);
      setSession(current);
      setSessionHistory(sessions);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : 'Impossible de charger les opérations.',
      );
    } finally {
      setLoading(false);
    }
    // registerId : recharger quand le poste change de caisse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, registerMissing, registerId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const runAction = async (action: () => Promise<void>, successMessage: string) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(successMessage);
      await loadData();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'L’opération a échoué.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenSession = (event: FormEvent) => {
    event.preventDefault();
    void runAction(async () => {
      await openCashSession(token, Number(openingFloat));
    }, 'Session de caisse ouverte.');
  };

  const handleMovement = (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    void runAction(async () => {
      await createCashMovement(token, session.id, {
        type: movementType,
        amount: Number(movementAmount),
        reason: movementReason.trim(),
      });
      setMovementAmount('');
      setMovementReason('');
    }, 'Mouvement de caisse enregistré.');
  };

  if (!isManager) {
    return (
      <BackofficeLayout>
        <div className="page-heading">
          <div>
            <p className="eyebrow">Opérations</p>
            <h1>Accès réservé</h1>
            <p className="muted">Les sessions de caisse sont réservées aux gérants.</p>
          </div>
        </div>
      </BackofficeLayout>
    );
  }

  return (
    <BackofficeLayout>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Gestion financière</p>
          <h1>Tiroir et caisse centrale</h1>
          <p className="muted">{workspace.branch.name}</p>
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={() => void loadData()}
          disabled={loading}
        >
          Actualiser
        </button>
      </div>

      {error ? (
        <p role="alert" className="error-message">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="success-message">
          {notice}
        </p>
      ) : null}

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Session de caisse{register && activeRegisters.length > 1 ? ` · ${register.name}` : ''}</h2>
            <p className="muted">
              {registerMissing
                ? 'Plusieurs caisses dans cet établissement : choisissez la caisse de ce poste dans le menu de gauche.'
                : session
                  ? `Ouverte le ${dateTime.format(new Date(session.openedAt))}`
                  : 'Aucune session ouverte pour cette caisse.'}
            </p>
          </div>
          {session ? (
            <strong>Espèces attendues : {money.format(session.expectedCash)}</strong>
          ) : null}
        </div>

        {registerMissing ? null : !session ? (
          <form className="product-form" onSubmit={handleOpenSession}>
            <div className="form-grid">
              <label>
                Fond de caisse initial (TND)
                <input
                  type="number"
                  min="0"
                  step="0.001"
                  required
                  value={openingFloat}
                  onChange={(event) => setOpeningFloat(event.target.value)}
                />
              </label>
            </div>
            <button type="submit" className="primary-button" disabled={saving}>
              Ouvrir la session
            </button>
          </form>
        ) : (
          <>
            <div className="metric-row">
              <article className="metric-card">
                <span>Fond initial</span>
                <strong>{money.format(session.openingFloat)}</strong>
              </article>
              <article className="metric-card">
                <span>Mouvements</span>
                <strong>{session.movements.length}</strong>
              </article>
              <article className="metric-card">
                <span>Espèces attendues</span>
                <strong>{money.format(session.expectedCash)}</strong>
              </article>
            </div>
            {session.summary ? (
              <div className="metric-row">
                {session.summary.payments.map((row) => (
                  <article className="metric-card" key={`${row.method}-${row.label}`}>
                    <span>{row.label}</span>
                    <strong>{money.format(row.amount)}</strong>
                    <small>{row.count} encaissement(s)</small>
                  </article>
                ))}
                <article className="metric-card">
                  <span>Remboursements en espèces</span>
                  <strong>{money.format(session.summary.cashRefunds.amount)}</strong>
                  <small>{session.summary.cashRefunds.count} sortie(s) du tiroir</small>
                </article>
              </div>
            ) : null}
            <form className="product-form" onSubmit={handleMovement}>
              <h3>Entrée ou sortie d’espèces</h3>
              <div className="form-grid">
                <label>
                  Type
                  <select
                    value={movementType}
                    onChange={(event) =>
                      setMovementType(event.target.value as 'cash_in' | 'cash_out')
                    }
                  >
                    <option value="cash_in">Entrée</option>
                    <option value="cash_out">Sortie</option>
                  </select>
                </label>
                <label>
                  Montant (TND)
                  <input
                    type="number"
                    min="0.001"
                    step="0.001"
                    required
                    value={movementAmount}
                    onChange={(event) => setMovementAmount(event.target.value)}
                  />
                </label>
                <label>
                  Motif
                  <input
                    required
                    maxLength={120}
                    value={movementReason}
                    onChange={(event) => setMovementReason(event.target.value)}
                  />
                </label>
              </div>
              <button type="submit" className="secondary-button" disabled={saving}>
                Enregistrer le mouvement
              </button>
            </form>
            <DrawerClosing key={session.id} token={token} session={session} saving={saving} runAction={runAction} />
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Heure</th>
                    <th>Type</th>
                    <th>Motif</th>
                    <th>Montant</th>
                  </tr>
                </thead>
                <tbody>
                  {session.movements.map((movement) => (
                    <tr key={movement.id}>
                      <td>{dateTime.format(new Date(movement.createdAt))}</td>
                      <td>{movement.type === 'cash_in' ? 'Entrée' : 'Sortie'}</td>
                      <td>{movement.reason}</td>
                      <td>
                        {movement.type === 'cash_in' ? '+' : '−'}
                        {money.format(movement.amount)}
                      </td>
                    </tr>
                  ))}
                  {!session.movements.length ? (
                    <tr>
                      <td colSpan={4}>Aucun mouvement manuel.</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <SafePanel token={token} session={session} saving={saving} runAction={runAction} />

      <section className="panel">
        <h2>Sessions précédentes</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {activeRegisters.length > 1 ? <th>Caisse</th> : null}
                <th>Ouverture</th>
                <th>Clôture</th>
                <th>Fond initial</th>
                <th>Attendu</th>
                <th>Compté</th>
                <th>Écart</th>
                <th>Versé au coffre</th>
              </tr>
            </thead>
            <tbody>
              {sessionHistory
                .filter((item) => item.status === 'closed')
                .map((item) => (
                  <tr key={item.id}>
                    {activeRegisters.length > 1 ? <td>{item.register?.name ?? '—'}</td> : null}
                    <td>{dateTime.format(new Date(item.openedAt))}</td>
                    <td>{item.closedAt ? dateTime.format(new Date(item.closedAt)) : '—'}</td>
                    <td>{money.format(item.openingFloat)}</td>
                    <td>{money.format(item.expectedCash)}</td>
                    <td>{item.closingCash === null ? '—' : money.format(item.closingCash)}</td>
                    <td>{item.difference === null ? '—' : money.format(item.difference)}</td>
                    <td>{item.safeDeposit === null ? '—' : money.format(item.safeDeposit)}</td>
                  </tr>
                ))}
              {!sessionHistory.some((item) => item.status === 'closed') ? (
                <tr>
                  <td colSpan={7}>Aucune session clôturée.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </BackofficeLayout>
  );
}

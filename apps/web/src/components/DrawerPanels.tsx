import { cashCountTotal, SAFE_MOVEMENT_LABELS, TND_DENOMINATIONS } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { CashSession, closeCashSession } from '../lib/api';
import { addSafeMovement, getSafe, Safe, transferSafe } from '../lib/pos-api';
import { errorMessage, formatTnd } from '../lib/quantity';

type RunAction = (action: () => Promise<void>, successMessage: string) => Promise<void>;

const denominationLabel = (value: number) =>
  value >= 1 ? `${value} DT` : `${Math.round(value * 1000)} millimes`;
const signed = (amount: number) => `${amount > 0 ? '+' : ''}${formatTnd(amount)}`;

export function DrawerClosing({
  token,
  session,
  saving,
  runAction,
}: {
  token: string;
  session: CashSession;
  saving: boolean;
  runAction: RunAction;
}) {
  const [byDenomination, setByDenomination] = useState(true);
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [amount, setAmount] = useState('');
  const [deposit, setDeposit] = useState('');

  const count = TND_DENOMINATIONS.map((value) => ({ value, count: Number(counts[value] || 0) }));
  const counted = byDenomination ? cashCountTotal(count) : Number(amount || 0);
  const started = byDenomination ? Object.values(counts).some(Boolean) : amount !== '';
  const difference = Math.round((counted - session.expectedCash) * 1000) / 1000;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void runAction(async () => {
      await closeCashSession(token, session.id, {
        ...(byDenomination ? { count } : { closingCash: counted }),
        ...(Number(deposit) > 0 ? { safeDeposit: Number(deposit) } : {}),
      });
    }, 'Session clôturée et rapprochée.');
  };

  return (
    <form className="product-form" onSubmit={submit}>
      <h3>Comptage et clôture du tiroir</h3>
      <div className="filter-tabs" role="group" aria-label="Façon de compter">
        <button
          type="button"
          className={byDenomination ? 'selected' : ''}
          onClick={() => setByDenomination(true)}
        >
          Par billet et pièce
        </button>
        <button
          type="button"
          className={byDenomination ? '' : 'selected'}
          onClick={() => setByDenomination(false)}
        >
          Montant total
        </button>
      </div>
      {byDenomination ? (
        <div className="form-grid denomination-grid">
          {TND_DENOMINATIONS.map((value) => (
            <label key={value}>
              {denominationLabel(value)}
              <input
                type="number"
                min="0"
                step="1"
                placeholder="0"
                value={counts[value] ?? ''}
                onChange={(event) =>
                  setCounts((current) => ({ ...current, [value]: event.target.value }))
                }
              />
            </label>
          ))}
        </div>
      ) : (
        <div className="form-grid stock-line">
          <label>
            Espèces comptées (TND)
            <input
              type="number"
              min="0"
              step="0.001"
              required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
        </div>
      )}
      <div className="form-grid stock-line">
        <label>
          Versé à la caisse centrale (TND)
          <input
            type="number"
            min="0"
            max={counted}
            step="0.001"
            placeholder="0"
            value={deposit}
            onChange={(event) => setDeposit(event.target.value)}
          />
          <small>Reste dans le tiroir : {formatTnd(counted - Number(deposit || 0))}</small>
        </label>
      </div>
      <p>
        Compté : <strong>{formatTnd(counted)}</strong> · Attendu :{' '}
        {formatTnd(session.expectedCash)} · Écart :{' '}
        <strong>
          {!started ? '—' : difference === 0 ? 'aucun' : signed(difference)}
        </strong>
      </p>
      <button type="submit" className="primary-button" disabled={saving || !started}>
        Clôturer la session
      </button>
    </form>
  );
}

const OPERATIONS = {
  to_safe: 'Du tiroir vers la caisse centrale',
  from_safe: 'De la caisse centrale vers le tiroir',
  contribution: 'Apport',
  bank_deposit: 'Remise en banque',
  withdrawal: 'Autre sortie',
} as const;
type Operation = keyof typeof OPERATIONS;
const isTransfer = (operation: Operation): operation is 'to_safe' | 'from_safe' =>
  operation === 'to_safe' || operation === 'from_safe';

export function SafePanel({
  token,
  session,
  saving,
  runAction,
}: {
  token: string;
  session: CashSession | null;
  saving: boolean;
  runAction: RunAction;
}) {
  const [safe, setSafe] = useState<Safe | null>(null);
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<Operation>('contribution');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      setSafe(await getSafe(token));
      setError('');
    } catch (failure) {
      setError(errorMessage(failure, 'Caisse centrale indisponible.'));
    }
  }, [token]);
  // La session change après un versement ou une clôture : relire aussi le solde.
  useEffect(() => {
    void load();
  }, [load, session]);

  const available = (Object.keys(OPERATIONS) as Operation[]).filter(
    (candidate) => session || !isTransfer(candidate),
  );
  const selected = available.includes(operation) ? operation : 'contribution';

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void runAction(async () => {
      if (isTransfer(selected)) {
        await transferSafe(token, session!.id, { direction: selected, amount: Number(amount) });
      } else {
        await addSafeMovement(token, { type: selected, amount: Number(amount), note: note.trim() });
      }
      setAmount('');
      setNote('');
      await load();
    }, 'Mouvement de la caisse centrale enregistré.');
  };

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <h2>Caisse centrale</h2>
          <p className="muted">Coffre de l’établissement, commun à toutes les caisses.</p>
        </div>
        <strong>Solde : {safe ? formatTnd(safe.balance) : '—'}</strong>
      </div>
      {error ? <div className="notice error-notice">{error}</div> : null}
      <form className="product-form" onSubmit={submit}>
        <div className="form-grid stock-line">
          <label>
            Opération
            <select
              value={selected}
              onChange={(event) => setOperation(event.target.value as Operation)}
            >
              {available.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {OPERATIONS[candidate]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Montant (TND)
            <input
              type="number"
              min="0.001"
              step="0.001"
              required
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          </label>
          {isTransfer(selected) ? null : (
            <label>
              Motif
              <input
                required
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          )}
        </div>
        <button type="submit" className="secondary-button" disabled={saving}>
          Enregistrer
        </button>
      </form>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Opération</th>
              <th>Détail</th>
              <th>Par</th>
              <th>Montant</th>
            </tr>
          </thead>
          <tbody>
            {safe?.movements.map((movement) => (
              <tr key={movement.id}>
                <td>{new Date(movement.createdAt).toLocaleString('fr-FR')}</td>
                <td>{SAFE_MOVEMENT_LABELS[movement.type]}</td>
                <td className="cell-muted">
                  {[movement.registerName, movement.note].filter(Boolean).join(' · ') || '—'}
                </td>
                <td>{movement.userName}</td>
                <td>{signed(movement.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {safe && safe.movements.length === 0 ? (
        <div className="empty-state">Aucun mouvement.</div>
      ) : null}
    </section>
  );
}

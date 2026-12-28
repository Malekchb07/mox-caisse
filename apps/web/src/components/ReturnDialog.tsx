import { PaymentMode, PaymentPart, returnAmount } from '@caisse/types';
import { FormEvent, useEffect, useState } from 'react';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { refundSale, Sale } from '../lib/api';
import { getPosConfig } from '../lib/pos-api';
import { PrintCode } from './PrintCode';
import { errorMessage, formatQuantity, formatTnd, newId, quantityStep } from '../lib/quantity';

/** Retour d'une partie ou de la totalité d'une vente. */
export function ReturnDialog({
  sale,
  onClose,
  onDone,
}: {
  sale: Sale;
  onClose: () => void;
  onDone: () => void;
}) {
  const { token } = useAuth();
  const { company } = useWorkspace();
  const [credit, setCredit] = useState<PaymentPart | null>(null);
  // Un même formulaire renvoyé après une coupure ne rembourse qu'une fois.
  const [id] = useState(newId);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [damaged, setDamaged] = useState<Record<string, boolean>>({});
  const [reason, setReason] = useState('');
  const [modes, setModes] = useState<PaymentMode[]>([]);
  const [paymentCode, setPaymentCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    getPosConfig(token)
      .then((config) => setModes(config.paymentModes))
      .catch((failure: unknown) => setError(errorMessage(failure, 'Modes de paiement indisponibles.')));
  }, [token]);

  const items = sale.items.flatMap((item) => {
    const remaining = Math.round((item.quantity - (item.returnedQuantity ?? 0)) * 1000) / 1000;
    return item.id && remaining > 0 ? [{ ...item, id: item.id, remaining }] : [];
  });
  const lines = items
    .map((item) => ({ item, quantity: Number(quantities[item.id] || 0) }))
    .filter((line) => line.quantity > 0);
  const amount =
    lines.reduce(
      (sum, line) => sum + Math.round(returnAmount(line.item, line.quantity) * 1000),
      0,
    ) / 1000;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const saved = await refundSale(token, sale.id, {
        id,
        reason: reason.trim(),
        lines: lines.map(({ item, quantity }) => ({
          itemId: item.id,
          quantity,
          restock: !damaged[item.id],
        })),
        ...(paymentCode ? { paymentCode } : {}),
      });
      const given = saved.refunds
        ?.find((refund) => refund.id === id)
        ?.payments.find((part) => part.kind === 'store_credit');
      if (given?.reference) setCredit(given);
      else onDone();
    } catch (failure) {
      setError(errorMessage(failure, 'Impossible d’enregistrer le retour.'));
      setSaving(false);
    }
  };

  if (credit) {
    return (
      <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Crédit magasin">
        <div className="product-modal">
          <h2>Crédit magasin de {formatTnd(credit.amount)}</h2>
          <p>
            Code du bon : <strong>{credit.reference}</strong>{' '}
            <PrintCode title={`Bon de ${formatTnd(credit.amount)}`} lines={[company.name, 'Crédit magasin']} code={credit.reference!} />
          </p>
          <p className="muted">Remettez ce code au client. Il figure aussi sur le ticket de retour et dans « Fidélité ».</p>
          <div className="modal-actions">
            <button type="button" className="primary-button" onClick={onDone}>Terminer</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Retour d’articles">
      <form className="product-modal" onSubmit={(event) => void submit(event)}>
        <div className="modal-heading">
          <div>
            <p className="eyebrow">Retour</p>
            <h2>Articles rendus par le client</h2>
          </div>
          <button
            type="button"
            className="text-button"
            onClick={() =>
              setQuantities(
                Object.fromEntries(items.map((item) => [item.id, String(item.remaining)])),
              )
            }
          >
            Tout retourner
          </button>
        </div>
        {items.map((item) => (
          <div className="form-grid stock-line" key={item.id}>
            <label>
              {item.productName}
              <input
                type="number"
                min="0"
                max={item.remaining}
                step={quantityStep(item.unit)}
                placeholder="0"
                value={quantities[item.id] ?? ''}
                onChange={(event) =>
                  setQuantities((current) => ({ ...current, [item.id]: event.target.value }))
                }
              />
              <small>Au plus {formatQuantity(item.remaining, item.unit)}</small>
            </label>
            <label>
              Destination
              <select
                value={damaged[item.id] ? 'damaged' : 'stock'}
                onChange={(event) =>
                  setDamaged((current) => ({
                    ...current,
                    [item.id]: event.target.value === 'damaged',
                  }))
                }
              >
                <option value="stock">Remettre en stock</option>
                <option value="damaged">Abîmé, hors stock</option>
              </select>
            </label>
          </div>
        ))}
        <div className="form-grid stock-line">
          <label>
            Motif
            <input
              required
              maxLength={500}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </label>
          <label>
            Rendu en
            <select value={paymentCode} onChange={(event) => setPaymentCode(event.target.value)}>
              <option value="">Même mode que la vente</option>
              {modes.map((mode) => (
                <option key={mode.code} value={mode.code}>
                  {mode.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {error ? <div className="notice error-notice">{error}</div> : null}
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={onClose} disabled={saving}>
            Annuler
          </button>
          <button
            type="submit"
            className="primary-button"
            disabled={saving || lines.length === 0 || !reason.trim()}
          >
            Rembourser {formatTnd(amount)}
          </button>
        </div>
      </form>
    </div>
  );
}

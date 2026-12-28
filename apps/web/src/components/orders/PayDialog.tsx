import type { OrderView } from '@caisse/types';
import { FormEvent, useState } from 'react';

import { payOrder } from '../../lib/orders-api';
import { formatTnd } from '../../lib/quantity';
import type { Shared } from './shared';

/** Encaisse sur la caisse de ce poste : le ticket fiscal est émis à ce moment. */
export function PayDialog(props: Shared & { order: OrderView; onClose: () => void; onDone: (order: OrderView) => void }) {
  const { order } = props;
  const [paymentCode, setPaymentCode] = useState(props.paymentModes[0]?.code ?? 'cash');
  const [reference, setReference] = useState('');
  const mode = props.paymentModes.find((row) => row.code === paymentCode);
  const early = order.method === 'delivery' && order.status === 'ready';
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const paid = await props.run(
      () => payOrder(props.token, order.id, {
        paymentCode, expectedTotal: order.total, ...(reference.trim() ? { reference: reference.trim() } : {}),
      }),
      `${order.reference} encaissée. Le ticket est dans « Ventes ».`,
    );
    if (paid) props.onDone(paid);
    else props.onClose();
  };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Encaisser la commande">
      <form className="product-modal" onSubmit={(event) => void submit(event)}>
        <h2>Encaisser {formatTnd(order.total)}</h2>
        <p className="muted">
          {order.reference}, {order.customer.name}. {early ? 'Payée d’avance : elle restera à livrer.' : 'Elle sera marquée remise au client.'}
        </p>
        <div className="form-grid">
          <label>Mode de paiement
            <select value={paymentCode} onChange={(event) => setPaymentCode(event.target.value)}>
              {props.paymentModes.map((row) => <option key={row.code} value={row.code}>{row.name}</option>)}
            </select>
          </label>
          {mode && mode.kind !== 'cash' && mode.kind !== 'account' ? (
            <label>{mode.kind === 'store_credit' ? 'Code du bon' : 'Référence (facultatif)'}
              <input required={mode.kind === 'store_credit'} maxLength={60} value={reference} onChange={(event) => setReference(event.target.value)} />
            </label>
          ) : null}
        </div>
        <div className="modal-actions">
          <button type="button" className="secondary-button" onClick={props.onClose}>Fermer</button>
          <button type="submit" className="primary-button" disabled={props.saving}>Encaisser</button>
        </div>
      </form>
    </div>
  );
}

import {
  ORDER_CHANNEL_LABELS,
  ORDER_METHOD_LABELS,
  ORDER_STATUS_LABELS,
  OrderView,
} from '@caisse/types';
import { FormEvent, useState } from 'react';

import {
  acceptOrder,
  cancelOrder,
  prepareOrder,
  reopenOrder,
  saveOrderContact,
} from '../../lib/orders-api';
import { formatQuantity, formatTnd, quantityStep } from '../../lib/quantity';
import { PrintSheet } from '../PrintSheet';
import { PayDialog } from './PayDialog';
import { DeliverySlip, isShort, momentOf, phoneLabel, Shared, TellCustomer } from './shared';

export function OrderDetail(props: Shared & { order: OrderView; onChange: (order: OrderView) => void; onClose: () => void }) {
  const { order, token, run, saving, canWork } = props;
  const [found, setFound] = useState<Record<string, string>>(() =>
    Object.fromEntries(order.items.map((item) => [item.id, String(item.quantity)])));
  const [paying, setPaying] = useState(false);
  const [contact, setContact] = useState<{ name: string; phone: string; address: string; note: string } | null>(null);
  const preparing = canWork && order.status === 'confirmed';
  const act = async (action: () => Promise<OrderView>, success: string) => {
    const changed = await run(action, success);
    if (changed) props.onChange(changed);
    return changed;
  };
  const prepare = () =>
    act(
      () => prepareOrder(token, order.id, order.items.map((item) => ({ itemId: item.id, quantity: Number(found[item.id] || 0) }))),
      `${order.reference} est prête. Prévenez le client.`,
    );
  const cancel = () => {
    const reason = window.prompt(`Pourquoi annuler ${order.reference} ? Le client verra ce motif.`)?.trim();
    if (reason) void act(() => cancelOrder(token, order.id, reason), 'Commande annulée. Prévenez le client.');
  };
  const saveContact = async (event: FormEvent) => {
    event.preventDefault();
    if (!contact) return;
    const saved = await act(
      () => saveOrderContact(token, order.id, { ...contact, address: contact.address || null, note: contact.note || null }),
      'Coordonnées enregistrées.',
    );
    if (saved) setContact(null);
  };
  const beforeShipping = ['new', 'confirmed', 'ready'].includes(order.status);
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>{order.reference} · {ORDER_STATUS_LABELS[order.status]}</h2>
          <p className="muted">{ORDER_CHANNEL_LABELS[order.channel]}{order.externalId ? ` (n° ${order.externalId})` : ''}, {momentOf(order.createdAt)}. {ORDER_METHOD_LABELS[order.method]}{order.zone ? ` : ${order.zone}, ${order.delay}` : ''}.</p>
        </div>
        <button type="button" className="secondary-button" onClick={props.onClose}>Fermer</button>
      </div>
      <p>
        <strong>{order.customer.name}</strong> · {phoneLabel(order.customer.phone)}{order.customer.email ? ` · ${order.customer.email}` : ''}
        {order.address ? <><br />{order.address}</> : null}
        {order.note ? <><br /><em>« {order.note} »</em></> : null}
        {order.cancelReason ? <><br />Motif de l’annulation : {order.cancelReason}</> : null}
      </p>
      <p>
        {canWork ? <TellCustomer order={order} shop={props.shop} /> : null}
        {canWork && beforeShipping ? (
          <button type="button" className="text-button" onClick={() => setContact(contact ? null : {
            name: order.customer.name, phone: order.customer.phone, address: order.address ?? '', note: order.note ?? '',
          })}>Modifier les coordonnées</button>
        ) : null}
        {order.status !== 'new' && order.status !== 'cancelled' ? (
          <PrintSheet label="Imprimer le bon"><DeliverySlip order={order} seller={props.setup.seller} /></PrintSheet>
        ) : null}
      </p>
      {contact ? (
        <form className="form-grid" onSubmit={(event) => void saveContact(event)}>
          <label>Nom<input required maxLength={120} value={contact.name} onChange={(event) => setContact({ ...contact, name: event.target.value })} /></label>
          <label>Téléphone<input required maxLength={30} value={contact.phone} onChange={(event) => setContact({ ...contact, phone: event.target.value })} /></label>
          <label>Adresse<input required={order.method === 'delivery'} maxLength={300} value={contact.address} onChange={(event) => setContact({ ...contact, address: event.target.value })} /></label>
          <label>Remarque<input maxLength={500} value={contact.note} onChange={(event) => setContact({ ...contact, note: event.target.value })} /></label>
          <div className="report-actions"><button type="submit" className="primary-button" disabled={saving}>Enregistrer</button></div>
        </form>
      ) : null}
      <div className="table-scroll">
        <table>
          <thead><tr><th>Article</th><th className="number">Commandé</th><th className="number">{preparing ? 'Trouvé' : 'Préparé'}</th><th className="number">Prix TTC</th><th className="number">Total TTC</th></tr></thead>
          <tbody>
            {order.items.map((item) => (
              <tr key={item.id}>
                <td>{item.productName}</td>
                <td className="number">{formatQuantity(item.quantity, item.unit)}</td>
                <td className="number">
                  {preparing ? (
                    <input className="order-found" aria-label={`Trouvé : ${item.productName}`} type="number" min="0" max={item.quantity} step={quantityStep(item.unit)} value={found[item.id] ?? ''} onChange={(event) => setFound({ ...found, [item.id]: event.target.value })} />
                  ) : item.preparedQuantity === null ? '—' : (
                    <span className={isShort(item) ? 'order-short' : ''}>{formatQuantity(item.preparedQuantity, item.unit)}</span>
                  )}
                </td>
                <td className="number">{formatTnd(item.unitPrice)}</td>
                <td className="number">{formatTnd(item.lineTotal)}</td>
              </tr>
            ))}
            {order.method === 'delivery' ? <tr><td colSpan={4}>Livraison</td><td className="number">{order.deliveryFee > 0 ? formatTnd(order.deliveryFee) : 'Offerte'}</td></tr> : null}
          </tbody>
          <tfoot><tr><td colSpan={4}><strong>Total TTC</strong>{order.paidLabel ? ` · payé : ${order.paidLabel}` : ''}</td><td className="number"><strong>{formatTnd(order.total)}</strong></td></tr></tfoot>
        </table>
      </div>
      {canWork ? (
        <div className="modal-actions">
          {props.isManager && beforeShipping ? <button type="button" className="secondary-button" disabled={saving} onClick={cancel}>Annuler la commande</button> : null}
          {order.status === 'ready' && !order.saleId ? <button type="button" className="secondary-button" disabled={saving} onClick={() => void act(() => reopenOrder(token, order.id), 'Préparation reprise.')}>Reprendre la préparation</button> : null}
          {order.status === 'new' ? <button type="button" className="primary-button" disabled={saving} onClick={() => void act(() => acceptOrder(token, order.id), 'Commande acceptée. Prévenez le client.')}>Accepter</button> : null}
          {preparing ? <button type="button" className="primary-button" disabled={saving} onClick={() => void prepare()}>Marquer prête</button> : null}
          {order.status === 'ready' && !order.saleId ? <button type="button" className={order.method === 'pickup' ? 'primary-button' : 'secondary-button'} onClick={() => setPaying(true)}>{order.method === 'pickup' ? 'Encaisser et remettre' : 'Encaisser d’avance'}</button> : null}
        </div>
      ) : null}
      {order.status === 'ready' && order.method === 'delivery' ? <p className="muted">Pour la livrer, ouvrez l’onglet « Tournées ».</p> : null}
      <h3>Historique</h3>
      <ul className="order-events">
        {order.events.map((event) => <li key={event.at + event.label}>{momentOf(event.at)} · {event.label}{event.byName ? ` (${event.byName})` : ''}</li>)}
      </ul>
      {paying ? <PayDialog {...props} onClose={() => setPaying(false)} onDone={(paid) => { setPaying(false); props.onChange(paid); }} /> : null}
    </section>
  );
}

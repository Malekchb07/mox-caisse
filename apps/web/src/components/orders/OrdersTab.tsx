import { ORDER_METHOD_LABELS, ORDER_STATUS_LABELS, ORDER_STATUSES, OrderView } from '@caisse/types';
import { useCallback, useEffect, useState } from 'react';

import { getOrders, OrderFilter } from '../../lib/orders-api';
import { formatTnd } from '../../lib/quantity';
import { OrderDetail } from './OrderDetail';
import { OrderForm } from './OrderForm';
import { momentOf, phoneLabel, Shared } from './shared';

export function OrdersTab(props: Shared) {
  const { token, fail } = props;
  const [status, setStatus] = useState<OrderFilter>('open');
  const [search, setSearch] = useState('');
  const [orders, setOrders] = useState<OrderView[] | null>(null);
  const [open, setOpen] = useState<OrderView | null>(null);
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => {
    getOrders(token, status, search.trim()).then(setOrders, fail);
  }, [fail, search, status, token]);
  useEffect(() => {
    const first = setTimeout(load, 250);
    // Une commande en ligne arrive sans qu'on touche à l'écran.
    const timer = setInterval(load, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [load]);
  const changed = (order: OrderView) => {
    setCreating(false);
    setOpen(order);
    load();
  };
  return (
    <>
      {creating ? <OrderForm {...props} onDone={changed} onClose={() => setCreating(false)} /> : null}
      {open ? <OrderDetail key={`${open.id}:${open.status}:${open.saleId}`} {...props} order={open} onChange={changed} onClose={() => setOpen(null)} /> : null}
      <section className="panel">
        <div className="panel-toolbar">
          <div><h2>Commandes</h2><p className="muted">La liste se met à jour toute seule.</p></div>
          {props.canWork && !creating ? <button type="button" className="primary-button" onClick={() => { setOpen(null); setCreating(true); }}>+ Commande</button> : null}
        </div>
        <div className="form-grid">
          <label>Afficher
            <select value={status} onChange={(event) => setStatus(event.target.value as OrderFilter)}>
              <option value="open">En cours</option>
              {ORDER_STATUSES.map((row) => <option key={row} value={row}>{ORDER_STATUS_LABELS[row]}</option>)}
              <option value="all">Toutes</option>
            </select>
          </label>
          <label>Rechercher<input value={search} placeholder="Nom, téléphone ou numéro" onChange={(event) => setSearch(event.target.value)} /></label>
        </div>
        {!orders ? <p className="muted">Chargement…</p> : orders.length === 0 ? <p className="empty-state">Aucune commande.</p> : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Commande</th><th>Client</th><th>Remise</th><th className="number">Total</th><th>État</th><th>Actions</th></tr></thead>
              <tbody>
                {orders.map((order) => (
                  <tr key={order.id}>
                    <td>{order.reference}<br /><small className="muted">{momentOf(order.createdAt)}</small></td>
                    <td>{order.customer.name}<br /><small className="muted">{phoneLabel(order.customer.phone)}</small></td>
                    <td>{ORDER_METHOD_LABELS[order.method]}{order.zone ? <><br /><small className="muted">{order.zone}</small></> : null}</td>
                    <td className="number">{formatTnd(order.total)}{order.saleId ? <><br /><small className="muted">Payée</small></> : null}</td>
                    <td><span className={`status-pill order-${order.status}`}>{ORDER_STATUS_LABELS[order.status]}</span></td>
                    <td><button type="button" className="text-button" onClick={() => { setCreating(false); setOpen(order); window.scrollTo({ top: 0 }); }}>Ouvrir</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {orders?.length === 300 ? <p className="muted">300 commandes au plus sont affichées : cherchez les autres.</p> : null}
      </section>
    </>
  );
}

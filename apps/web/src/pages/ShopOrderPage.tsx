import { ORDER_METHOD_LABELS, OrderStatus, ShopOrderView } from '@caisse/types';
import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { cancelShopOrder, getShopOrder } from '../lib/orders-api';
import { errorMessage, formatQuantity, formatTnd } from '../lib/quantity';
import { ShopFooter } from './ShopPage';

const MESSAGES: Record<OrderStatus, string> = {
  new: 'Commande reçue : le magasin va la confirmer.',
  confirmed: 'Commande acceptée, en préparation.',
  ready: 'Votre commande est prête.',
  shipped: 'Votre commande est en route.',
  delivered: 'Commande remise. Merci !',
  cancelled: 'Commande annulée.',
};

export function ShopOrderPage() {
  const { slug = '', token = '' } = useParams();
  const [order, setOrder] = useState<ShopOrderView | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const load = () => getShopOrder(slug, token).then(setOrder, (failure) => setError(errorMessage(failure, 'Suivi indisponible.')));
    void load();
    const timer = setInterval(() => void load(), 60_000);
    return () => clearInterval(timer);
  }, [slug, token]);
  const cancel = () => {
    if (!window.confirm('Annuler cette commande ?')) return;
    setError('');
    cancelShopOrder(slug, token).then(setOrder, (failure) => setError(errorMessage(failure, 'Annulation impossible.')));
  };
  if (!order) return <main className="shop-shell">{error ? <p role="alert" className="notice error-notice">{error}</p> : <p className="muted">Chargement…</p>}</main>;
  return (
    <main className="shop-shell">
      <header className="shop-header"><h1>{order.seller.name}</h1><p>Commande {order.reference}</p></header>
      {error ? <p role="alert" className="notice error-notice">{error}</p> : null}
      <section className="panel">
        <h2>{MESSAGES[order.status]}</h2>
        {order.cancelReason ? <p>{order.cancelReason}</p> : null}
        <p className="muted">
          {order.customerName}, le {new Date(order.createdAt).toLocaleString('fr-FR', { timeZone: 'Africa/Tunis', dateStyle: 'long', timeStyle: 'short' })}.{' '}
          {ORDER_METHOD_LABELS[order.method]}{order.address ? ` : ${order.address}, ${order.zone}, ${order.delay}` : ''}.
        </p>
        <table className="shop-summary">
          <tbody>
            {order.items.map((item) => {
              const missing = item.preparedQuantity === null ? 0 : item.quantity - item.preparedQuantity;
              return (
                <tr key={item.id}>
                  <td>{item.productName}<br /><small className="muted">{formatQuantity(item.preparedQuantity ?? item.quantity, item.unit)} × {formatTnd(item.unitPrice)}{missing > 0 ? `, manque ${formatQuantity(missing, item.unit)}` : ''}</small></td>
                  <td className="number">{formatTnd(item.lineTotal)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <dl className="shop-total">
          {order.method === 'delivery' ? <div><dt>Livraison</dt><dd>{order.deliveryFee === 0 ? 'Offerte' : formatTnd(order.deliveryFee)}</dd></div> : null}
          <div><dt><strong>Total TTC{order.paid ? ', payé' : ''}</strong></dt><dd><strong>{formatTnd(order.total)}</strong></dd></div>
        </dl>
        {order.terms ? <details className="shop-terms"><summary>Conditions acceptées</summary><p>{order.terms}</p></details> : null}
        <p className="muted no-print">Gardez l’adresse de cette page : elle seule permet de suivre votre commande.</p>
        <div className="modal-actions no-print">
          {order.canCancel ? <button type="button" className="secondary-button" onClick={cancel}>Annuler ma commande</button> : null}
          <button type="button" className="secondary-button" onClick={() => window.print()}>Imprimer</button>
          <Link className="primary-button" to={`/boutique/${slug}`}>Retour à la boutique</Link>
        </div>
      </section>
      <ShopFooter seller={order.seller} />
    </main>
  );
}

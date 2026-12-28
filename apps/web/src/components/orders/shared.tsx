import {
  ORDER_METHOD_LABELS,
  OrderView,
  PaymentMode,
} from '@caisse/types';

import type { Product } from '../../lib/api';
import type { OrderSetup, Seller } from '../../lib/orders-api';
import { international } from '../../lib/phone';
import { formatQuantity, formatTnd } from '../../lib/quantity';

export type Shared = {
  token: string;
  shop: string;
  /** Le comptable consulte sans rien modifier. */
  canWork: boolean;
  isManager: boolean;
  setup: OrderSetup;
  reloadSetup: () => void;
  products: Product[];
  paymentModes: PaymentMode[];
  saving: boolean;
  run: <T>(action: () => Promise<T>, success: string) => Promise<T | null>;
  fail: (error: unknown) => void;
};

/** Jour et heure d'un instant, à Tunis. */
export const momentOf = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { timeZone: 'Africa/Tunis', dateStyle: 'short', timeStyle: 'short' });
export const phoneLabel = (phone: string) => phone.replace(/^(..)(...)(...)$/, '$1 $2 $3');
export const quantityOf = (item: OrderView['items'][number]) => item.preparedQuantity ?? item.quantity;
export const isShort = (item: OrderView['items'][number]) =>
  item.preparedQuantity !== null && item.preparedQuantity < item.quantity;

function orderMessage(order: OrderView, shop: string): string {
  const missing = order.items.filter(isShort);
  const due = order.saleId ? 'déjà payée' : `${formatTnd(order.total)} à payer`;
  const status = {
    new: 'nous avons bien reçu votre commande et nous vous répondons vite.',
    confirmed: `votre commande est acceptée (${formatTnd(order.total)}). ${order.method === 'delivery' ? `Livraison : ${order.delay ?? ''}.` : 'Nous vous prévenons dès qu’elle est prête.'}`,
    ready:
      (missing.length > 0
        ? `il manque : ${missing.map((item) => `${item.productName} (${formatQuantity(item.quantity - item.preparedQuantity!, item.unit)})`).join(', ')}. `
        : '') +
      `votre commande est prête, ${due}.${order.method === 'pickup' ? ' Vous pouvez venir la retirer.' : ''}`,
    shipped: `votre commande est en route, ${due}.`,
    delivered: 'votre commande vous a été remise. Merci !',
    cancelled: `votre commande est annulée${order.cancelReason ? ` : ${order.cancelReason}` : ''}.`,
  }[order.status];
  const link = order.tracking
    ? ` Suivi : ${window.location.origin}/boutique/${order.tracking.slug}/commande/${order.tracking.token}`
    : '';
  return `${shop}, commande ${order.reference} : bonjour ${order.customer.name}, ${status}${link}`;
}

/** Message prêt : l'équipe l'ouvre dans son téléphone et l'envoie elle-même. */
export function TellCustomer({ order, shop }: { order: OrderView; shop: string }) {
  const phone = international(order.customer.phone);
  const text = encodeURIComponent(orderMessage(order, shop));
  return (
    <>
      <a className="text-button" href={`https://wa.me/${phone}?text=${text}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
      <a className="text-button" href={`sms:+${phone}?body=${text}`}>SMS</a>
      <a className="text-button" href={`tel:+${phone}`}>Appeler</a>
    </>
  );
}

const Party = ({ title, lines }: { title: string; lines: Array<string | null> }) => (
  <div>
    <strong>{title}</strong>
    {lines.filter(Boolean).map((line) => <div key={line}>{line}</div>)}
  </div>
);

/** Bon qui accompagne la marchandise : vendeur, client, articles, frais et reste à payer. */
export function DeliverySlip({ order, seller, departedAt }: { order: OrderView; seller: Seller; departedAt?: string }) {
  return (
    <section className="sheet-page">
      <h1>Bon de {order.method === 'delivery' ? 'livraison' : 'retrait'} {order.reference}</h1>
      <p>
        Commandé le {momentOf(order.createdAt)}
        {departedAt ? `, parti le ${momentOf(departedAt)}` : ''}
      </p>
      <div className="sheet-parties">
        <Party title="Vendeur" lines={[seller.name, seller.taxId ? `MF ${seller.taxId}` : null, seller.address, seller.phone]} />
        <Party title="Client" lines={[order.customer.name, order.address ?? ORDER_METHOD_LABELS[order.method], order.zone, phoneLabel(order.customer.phone)]} />
      </div>
      <table>
        <thead><tr><th>Article</th><th className="number">Quantité</th><th className="number">Prix TTC</th><th className="number">Total TTC</th></tr></thead>
        <tbody>
          {order.items.filter((item) => quantityOf(item) > 0).map((item) => (
            <tr key={item.id}>
              <td>{item.productName}</td>
              <td className="number">{formatQuantity(quantityOf(item), item.unit)}</td>
              <td className="number">{formatTnd(item.unitPrice)}</td>
              <td className="number">{formatTnd(item.lineTotal)}</td>
            </tr>
          ))}
          {order.deliveryFee > 0 ? <tr><td colSpan={3}>Livraison</td><td className="number">{formatTnd(order.deliveryFee)}</td></tr> : null}
        </tbody>
        <tfoot>
          <tr><td colSpan={3}>Total TTC</td><td className="number">{formatTnd(order.total)}</td></tr>
          <tr><td colSpan={3}>Reste à payer</td><td className="number">{formatTnd(order.saleId ? 0 : order.total)}</td></tr>
        </tfoot>
      </table>
      {order.note ? <p>Remarque : {order.note}</p> : null}
      <p className="sheet-sign">Reçu le ………………… Signature du client :</p>
    </section>
  );
}

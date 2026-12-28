import {
  activePromotion,
  ORDER_CHANNEL_LABELS,
  ORDER_METHOD_LABELS,
  OrderChannel,
  OrderMethod,
  OrderView,
  zoneFee,
} from '@caisse/types';
import { FormEvent, useState } from 'react';

import { createOrder } from '../../lib/orders-api';
import { formatTnd, newId, quantityStep } from '../../lib/quantity';
import type { Shared } from './shared';

const CHANNELS: OrderChannel[] = ['phone', 'social', 'counter'];

/** Commande reçue par téléphone, message ou au comptoir. */
export function OrderForm(props: Shared & { onDone: (order: OrderView) => void; onClose: () => void }) {
  const zones = props.setup.zones.filter((zone) => zone.isActive);
  const [form, setForm] = useState({
    id: newId(), channel: 'phone' as OrderChannel, name: '', phone: '', method: 'delivery' as OrderMethod,
    zoneId: zones[0]?.id ?? '', address: '', note: '',
  });
  const [lines, setLines] = useState([{ key: newId(), productId: '', quantity: '1' }]);
  const product = (id: string) => props.products.find((row) => String(row.id) === id);
  const priceOf = (id: string) => {
    const row = product(id);
    return row ? (activePromotion(row, new Date())?.price ?? row.price) : 0;
  };
  const itemsTotal = lines.reduce((sum, line) => sum + Math.round(priceOf(line.productId) * 1000 * Number(line.quantity || 0)), 0) / 1000;
  const zone = zones.find((row) => row.id === form.zoneId);
  const fee = form.method === 'delivery' && zone ? zoneFee(zone, itemsTotal) : 0;
  const setLine = (key: string, change: Partial<(typeof lines)[number]>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const { address, zoneId, note, ...rest } = form;
    const saved = await props.run(
      () => createOrder(props.token, {
        ...rest,
        ...(form.method === 'delivery' ? { address, zoneId } : {}),
        ...(note ? { note } : {}),
        items: lines.filter((line) => line.productId).map((line) => ({ productId: Number(line.productId), quantity: Number(line.quantity) })),
      }),
      'Commande enregistrée.',
    );
    if (saved) props.onDone(saved);
  };
  return (
    <form className="panel" onSubmit={(event) => void submit(event)}>
      <div className="panel-toolbar"><h2>Nouvelle commande</h2><button type="button" className="secondary-button" onClick={props.onClose}>Fermer</button></div>
      <div className="form-grid">
        <label>Reçue par
          <select value={form.channel} onChange={(event) => setForm({ ...form, channel: event.target.value as OrderChannel })}>
            {CHANNELS.map((channel) => <option key={channel} value={channel}>{ORDER_CHANNEL_LABELS[channel]}</option>)}
          </select>
        </label>
        <label>Remise
          <select value={form.method} onChange={(event) => setForm({ ...form, method: event.target.value as OrderMethod })}>
            {(Object.keys(ORDER_METHOD_LABELS) as OrderMethod[]).map((method) => <option key={method} value={method}>{ORDER_METHOD_LABELS[method]}</option>)}
          </select>
        </label>
        <label>Nom du client<input required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label>Téléphone<input required inputMode="tel" maxLength={30} value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /><small>Un client déjà enregistré est retrouvé par ce numéro.</small></label>
        {form.method === 'delivery' ? (
          <>
            <label>Zone
              <select required value={form.zoneId} onChange={(event) => setForm({ ...form, zoneId: event.target.value })}>
                <option value="">Sélectionner</option>
                {zones.map((row) => <option key={row.id} value={row.id}>{row.name} · {formatTnd(row.fee)}</option>)}
              </select>
              {zones.length === 0 ? <small>Créez d’abord une zone dans « Réglages ».</small> : null}
            </label>
            <label>Adresse<input required maxLength={300} value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></label>
          </>
        ) : null}
        <label>Remarque<input maxLength={500} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></label>
      </div>
      {lines.map((line) => (
        <div className="form-grid stock-line" key={line.key}>
          <label>Article
            <select required value={line.productId} onChange={(event) => setLine(line.key, { productId: event.target.value })}>
              <option value="">Sélectionner</option>
              {props.products.map((row) => <option key={row.id} value={row.id}>{row.name} · {formatTnd(priceOf(String(row.id)))}</option>)}
            </select>
          </label>
          <label>Quantité<input required type="number" min={quantityStep(product(line.productId)?.unit)} step={quantityStep(product(line.productId)?.unit)} value={line.quantity} onChange={(event) => setLine(line.key, { quantity: event.target.value })} /></label>
        </div>
      ))}
      <div className="report-actions">
        <button type="button" className="text-button" onClick={() => setLines([...lines, { key: newId(), productId: '', quantity: '1' }])}>+ Article</button>
        {lines.length > 1 ? <button type="button" className="text-button" onClick={() => setLines(lines.slice(0, -1))}>Retirer le dernier</button> : null}
      </div>
      <p>Articles {formatTnd(itemsTotal)}{form.method === 'delivery' ? `, livraison ${formatTnd(fee)}` : ''}. <strong>Total {formatTnd(itemsTotal + fee)}</strong></p>
      <div className="modal-actions"><button type="submit" className="primary-button" disabled={props.saving}>Enregistrer la commande</button></div>
    </form>
  );
}

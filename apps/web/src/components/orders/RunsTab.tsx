import { DeliveryRunView, OrderView, StopOutcome } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { deliverOrder, getOrders, getRuns, startRun, undeliveredOrder } from '../../lib/orders-api';
import { formatTnd, newId } from '../../lib/quantity';
import { PrintSheet } from '../PrintSheet';
import { PayDialog } from './PayDialog';
import { DeliverySlip, momentOf, phoneLabel, Shared, TellCustomer } from './shared';

const OUTCOMES: Record<StopOutcome, string> = { pending: 'En route', delivered: 'Livrée', failed: 'Non livrée' };
const sum = (amounts: number[]) => amounts.reduce((total, amount) => total + Math.round(amount * 1000), 0) / 1000;
const dueOn = (order: OrderView) => (order.saleId ? 0 : order.total);

function RunSheet({ run, seller }: { run: DeliveryRunView; seller: Shared['setup']['seller'] }) {
  return (
    <section className="sheet-page">
      <h1>Feuille de route {run.reference}</h1>
      <p>{seller.name}. Départ : {momentOf(run.departedAt)}. Chauffeur : {run.driver.name}{run.driver.phone ? ` (${run.driver.phone})` : ''}{run.vehicle ? `. Véhicule : ${run.vehicle}` : ''}</p>
      <table>
        <thead><tr><th>N°</th><th>Commande</th><th>Client et adresse</th><th className="number">À encaisser</th><th>Résultat</th></tr></thead>
        <tbody>
          {run.stops.map(({ id, order }, index) => (
            <tr key={id}>
              <td>{index + 1}</td><td>{order.reference}</td>
              <td>{order.customer.name}, {phoneLabel(order.customer.phone)}<br />{order.address}, {order.zone}{order.note ? <><br />{order.note}</> : null}</td>
              <td className="number">{formatTnd(dueOn(order))}</td><td>&nbsp;</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={3}>Total à encaisser</td><td className="number">{formatTnd(sum(run.stops.map((stop) => dueOn(stop.order))))}</td><td /></tr></tfoot>
      </table>
    </section>
  );
}

export function RunsTab(props: Shared) {
  const { token, fail, run: act, saving, canWork } = props;
  const drivers = props.setup.drivers.filter((row) => row.isActive);
  const vehicles = props.setup.vehicles.filter((row) => row.isActive);
  const [ready, setReady] = useState<OrderView[]>([]);
  const [runs, setRuns] = useState<DeliveryRunView[] | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [driverId, setDriverId] = useState(drivers.length === 1 ? drivers[0]!.id : '');
  const [vehicleId, setVehicleId] = useState('');
  const [runId, setRunId] = useState(newId);
  const [paying, setPaying] = useState<OrderView | null>(null);
  const load = useCallback(() => {
    getOrders(token, 'ready', '').then((rows) => setReady(rows.filter((row) => row.method === 'delivery').reverse()), fail);
    getRuns(token).then(setRuns, fail);
  }, [fail, token]);
  useEffect(load, [load]);
  const leave = async (event: FormEvent) => {
    event.preventDefault();
    // L'ordre de la liste devient l'ordre de passage.
    const orderIds = ready.map((order) => order.id).filter((id) => chosen.includes(id));
    const started = await act(
      () => startRun(token, { id: runId, driverId, orderIds, ...(vehicleId ? { vehicleId } : {}) }),
      'Tournée partie. Imprimez la feuille de route et les bons.',
    );
    if (started) {
      setChosen([]);
      setRunId(newId());
    }
    load();
  };
  const missed = async (order: OrderView) => {
    const reason = window.prompt(`Pourquoi ${order.reference} n’est-elle pas livrée ?`)?.trim();
    if (reason && (await act(() => undeliveredOrder(token, order.id, reason), `${order.reference} revient dans les commandes prêtes.`))) load();
  };
  const deliver = async (order: OrderView) => {
    if (await act(() => deliverOrder(token, order.id), `${order.reference} livrée.`)) load();
  };
  return (
    <>
      <form className="panel" onSubmit={(event) => void leave(event)}>
        <h2>Prêtes à livrer</h2>
        {ready.length === 0 ? <p className="empty-state">Aucune commande prête à livrer.</p> : (
          <>
            <div className="table-scroll">
              <table>
                <thead><tr><th>Choix</th><th>Commande</th><th>Client</th><th>Zone et adresse</th><th className="number">À encaisser</th></tr></thead>
                <tbody>
                  {ready.map((order) => (
                    <tr key={order.id}>
                      <td><input type="checkbox" aria-label={`Livrer ${order.reference}`} disabled={!canWork} checked={chosen.includes(order.id)} onChange={(event) => setChosen(event.target.checked ? [...chosen, order.id] : chosen.filter((id) => id !== order.id))} /></td>
                      <td>{order.reference}<br /><small className="muted">{momentOf(order.createdAt)}</small></td>
                      <td>{order.customer.name}<br /><small className="muted">{phoneLabel(order.customer.phone)}</small></td>
                      <td>{order.zone}<br /><small className="muted">{order.address}</small></td>
                      <td className="number">{formatTnd(dueOn(order))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {canWork ? (
              <div className="form-grid">
                <label>Chauffeur
                  <select required value={driverId} onChange={(event) => setDriverId(event.target.value)}>
                    <option value="">Sélectionner</option>
                    {drivers.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                  </select>
                  {drivers.length === 0 ? <small>Ajoutez un chauffeur dans « Réglages ».</small> : null}
                </label>
                <label>Véhicule
                  <select value={vehicleId} onChange={(event) => setVehicleId(event.target.value)}>
                    <option value="">Aucun</option>
                    {vehicles.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.registration}</option>)}
                  </select>
                </label>
                <div className="report-actions"><button type="submit" className="primary-button" disabled={saving || chosen.length === 0}>Faire partir ({chosen.length})</button></div>
              </div>
            ) : null}
          </>
        )}
      </form>
      {!runs ? <p className="muted">Chargement…</p> : runs.map((row) => (
        <section className="panel" key={row.id}>
          <div className="panel-toolbar">
            <div>
              <h2>{row.reference} · {row.closedAt ? 'Terminée' : 'En route'}</h2>
              <p className="muted">
                {row.driver.name}{row.vehicle ? `, ${row.vehicle}` : ''}, départ {momentOf(row.departedAt)}. Encaissé : {formatTnd(sum(row.stops.map((stop) => stop.collected)))}
                {row.closedAt ? '' : `, reste ${formatTnd(sum(row.stops.filter((stop) => stop.outcome === 'pending').map((stop) => dueOn(stop.order))))}`}.
              </p>
            </div>
            {row.closedAt ? null : (
              <div>
                <PrintSheet label="Feuille de route"><RunSheet run={row} seller={props.setup.seller} /></PrintSheet>
                <PrintSheet label="Bons de livraison">{row.stops.map((stop) => <DeliverySlip key={stop.id} order={stop.order} seller={props.setup.seller} departedAt={row.departedAt} />)}</PrintSheet>
              </div>
            )}
          </div>
          <div className="table-scroll">
            <table>
              <thead><tr><th>Commande</th><th>Client</th><th>Adresse</th><th>Résultat</th><th className="number">Montant</th><th>Actions</th></tr></thead>
              <tbody>
                {row.stops.map((stop) => (
                  <tr key={stop.id}>
                    <td>{stop.order.reference}</td>
                    <td>{stop.order.customer.name}<br /><small className="muted">{phoneLabel(stop.order.customer.phone)}</small></td>
                    <td>{stop.order.address}</td>
                    <td>{OUTCOMES[stop.outcome]}{stop.reason ?? stop.paymentLabel ? <><br /><small className="muted">{stop.reason ?? stop.paymentLabel}</small></> : null}</td>
                    <td className="number">{stop.outcome === 'pending' ? formatTnd(dueOn(stop.order)) : formatTnd(stop.collected)}</td>
                    <td>
                      {canWork && stop.outcome === 'pending' ? (
                        <>
                          {stop.order.saleId
                            ? <button type="button" className="text-button" disabled={saving} onClick={() => void deliver(stop.order)}>Livrée</button>
                            : <button type="button" className="text-button" disabled={saving} onClick={() => setPaying(stop.order)}>Livrée et payée</button>}
                          <button type="button" className="text-button" disabled={saving} onClick={() => void missed(stop.order)}>Non livrée</button>
                          <TellCustomer order={stop.order} shop={props.shop} />
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {paying ? <PayDialog key={paying.id} {...props} order={paying} onClose={() => { setPaying(null); load(); }} onDone={() => { setPaying(null); load(); }} /> : null}
    </>
  );
}

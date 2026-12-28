import type { SubscriptionPlanView, SubscriptionView } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import {
  assignSubscription,
  getSubscriptionPlans,
  getSubscriptions,
  saveSubscriptionPlan,
} from '../../lib/loyalty-api';
import { formatTnd } from '../../lib/quantity';
import { CustomerSelect } from '../selling/shared';
import { Shared, SubscriptionTable } from './shared';

const formOf = (plan?: SubscriptionPlanView) => ({
  productId: plan?.productId ?? ('' as number | ''),
  durationDays: String(plan?.durationDays ?? 30),
  uses: String(plan?.uses ?? ''),
  discountRate: String(plan?.discountRate ?? ''),
  isActive: plan?.isActive ?? true,
});

export function SubscriptionsTab(props: Shared) {
  const { token, fail, run } = props;
  const [plans, setPlans] = useState<SubscriptionPlanView[]>([]);
  const [rows, setRows] = useState<SubscriptionView[] | null>(null);
  const [form, setForm] = useState<ReturnType<typeof formOf> | null>(null);
  const [assigning, setAssigning] = useState<SubscriptionView | null>(null);
  const load = useCallback(() => {
    getSubscriptionPlans(token).then(setPlans, fail);
    getSubscriptions(token).then(setRows, fail);
  }, [fail, token]);
  useEffect(load, [load]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form || form.productId === '') return;
    const { productId } = form;
    const saved = await run(
      () => saveSubscriptionPlan(token, {
        productId,
        durationDays: Number(form.durationDays),
        uses: form.uses === '' ? null : Number(form.uses),
        discountRate: form.discountRate === '' ? null : Number(form.discountRate),
        isActive: form.isActive,
      }),
      'Formule enregistrée.',
    );
    if (saved) {
      setPlans(saved);
      setForm(null);
    }
  };
  const assign = async (customerId: number | '') => {
    if (!assigning || customerId === '') return;
    const done = await run(async () => { await assignSubscription(token, assigning.id, customerId); return true; }, 'Abonnement attribué.');
    if (done) {
      setAssigning(null);
      load();
    }
  };
  return (
    <>
      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Formules</h2>
            <p className="muted">Une formule est un article du catalogue : le vendre à un client ouvre son abonnement, le vendre encore le prolonge.</p>
          </div>
          {props.canEdit ? <button type="button" className="primary-button" onClick={() => setForm(form ? null : formOf())}>{form ? 'Fermer' : '+ Formule'}</button> : null}
        </div>
        {form ? (
          <form onSubmit={(event) => void submit(event)}>
            <div className="form-grid">
              <label>
                Article vendu
                <select required value={form.productId} disabled={plans.some((plan) => plan.productId === form.productId)} onChange={(event) => setForm({ ...form, productId: event.target.value ? Number(event.target.value) : '' })}>
                  <option value="">Sélectionner</option>
                  {props.products
                    .filter((product) => product.unit === 'piece' && (product.id === form.productId || !plans.some((plan) => plan.productId === product.id)))
                    .map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}
                </select>
                <small>Créez-le d’abord dans « Produits », avec son prix et sa TVA.</small>
              </label>
              <label>Durée (jours)<input required type="number" min="1" max="3650" value={form.durationDays} onChange={(event) => setForm({ ...form, durationDays: event.target.value })} /></label>
              <label>Passages compris<input type="number" min="1" max="10000" value={form.uses} onChange={(event) => setForm({ ...form, uses: event.target.value })} /><small>Vide : sans limite.</small></label>
              <label>Remise en caisse (%)<input type="number" min="0.01" max="100" step="0.01" value={form.discountRate} onChange={(event) => setForm({ ...form, discountRate: event.target.value })} /><small>Proposée quand le client est choisi.</small></label>
            </div>
            <label className="purchase-check"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} /> En vente</label>
            <div className="modal-actions"><button type="submit" className="primary-button" disabled={props.saving}>Enregistrer</button></div>
          </form>
        ) : null}
        {plans.length === 0 ? <p className="empty-state">Aucune formule.</p> : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Article</th><th className="number">Prix TTC</th><th>Durée</th><th>Passages</th><th className="number">Remise</th><th>État</th><th>Actions</th></tr></thead>
              <tbody>
                {plans.map((plan) => (
                  <tr key={plan.id}>
                    <td>{plan.productName}</td>
                    <td className="number">{formatTnd(plan.price)}</td>
                    <td>{plan.durationDays} jours</td>
                    <td>{plan.uses ?? 'Sans limite'}</td>
                    <td className="number">{plan.discountRate === null ? '—' : `${plan.discountRate} %`}</td>
                    <td>{plan.isActive ? 'En vente' : 'Arrêtée'}</td>
                    <td>{props.canEdit ? <button type="button" className="text-button" onClick={() => setForm(formOf(plan))}>Modifier</button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="panel">
        <h2>Abonnements vendus</h2>
        {assigning ? (
          <div className="form-grid">
            <label>Client de « {assigning.name} »<CustomerSelect customers={props.customers} value="" all="Choisir" onChange={(id) => void assign(id)} /></label>
          </div>
        ) : null}
        {rows ? <SubscriptionTable {...props} subscriptions={rows} onChange={load} onAssign={setAssigning} /> : <p className="muted">Chargement…</p>}
      </section>
    </>
  );
}

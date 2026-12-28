import type { CustomerAccountView, CustomerPriceView, CustomerStatement } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { dayLabel, PERIOD_PRESETS, tunisDay } from '../../lib/days';
import { formatTnd } from '../../lib/quantity';
import {
  addCustomerPrice,
  getCustomerPrices,
  getCustomerStatement,
  removeCustomerPrice,
  saveCustomer,
} from '../../lib/selling-api';
import { getFamilies } from '../../lib/stock-api';
import { PeriodFilter } from '../PeriodFilter';
import { ReportPrintStyle, ReportTable } from '../ReportTable';
import type { Shared } from './shared';

type View = { mode: 'list' } | { mode: 'form' | 'statement' | 'prices'; customer: CustomerAccountView | null };

export function CustomersTab(props: Shared) {
  const { customers, canEdit } = props;
  const [view, setView] = useState<View>({ mode: 'list' });
  const close = () => setView({ mode: 'list' });

  if (view.mode === 'form') return <CustomerForm {...props} customer={view.customer} onClose={close} />;
  if (view.mode === 'statement') return <Statement {...props} customer={view.customer!} onClose={close} />;
  if (view.mode === 'prices') return <Prices {...props} customer={view.customer!} onClose={close} />;
  const owed = customers.reduce((total, customer) => total + Math.round(customer.balance * 1000), 0);
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>Clients</h2>
          <p className="muted">Solde total : {formatTnd(owed / 1000)}. Un solde négatif est un acompte ou un avoir à la disposition du client.</p>
        </div>
        {canEdit ? <button type="button" className="primary-button" onClick={() => setView({ mode: 'form', customer: null })}>+ Client</button> : null}
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Nom</th><th>Matricule fiscal</th><th>Téléphone</th><th className="number">Solde</th>
              <th className="number">Plafond</th><th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {customers.map((customer) => (
              <tr key={customer.id}>
                <td>{customer.name}{customer.isActive ? '' : ' (désactivé)'}</td>
                <td>{customer.taxId ?? '—'}</td>
                <td>{customer.phone ?? '—'}</td>
                <td className="number">{formatTnd(customer.balance)}</td>
                <td className="number">
                  {customer.creditLimit === null ? '—' : formatTnd(customer.creditLimit)}
                  {customer.creditLimit !== null && customer.balance > customer.creditLimit ? <small className="muted"> dépassé</small> : null}
                </td>
                <td>
                  <button type="button" className="text-button" onClick={() => setView({ mode: 'statement', customer })}>Relevé</button>
                  <button type="button" className="text-button" onClick={() => setView({ mode: 'prices', customer })}>Prix convenus</button>
                  {canEdit ? <button type="button" className="text-button" onClick={() => setView({ mode: 'form', customer })}>Modifier</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {customers.length === 0 ? <p className="empty-state">Aucun client.</p> : null}
    </section>
  );
}

function CustomerForm(props: Shared & { customer: CustomerAccountView | null; onClose: () => void }) {
  const { customer } = props;
  const [form, setForm] = useState({
    name: customer?.name ?? '',
    phone: customer?.phone ?? '',
    email: customer?.email ?? '',
    address: customer?.address ?? '',
    taxId: customer?.taxId ?? '',
    paymentTermDays: String(customer?.paymentTermDays ?? ''),
    creditLimit: String(customer?.creditLimit ?? ''),
    vatExemptionRef: customer?.vatExemptionRef ?? '',
    vatExemptionUntil: customer?.vatExemptionUntil ?? '',
    note: customer?.note ?? '',
    isActive: customer?.isActive ?? true,
    messagesConsentDay: customer?.messagesConsentDay ?? '',
  });
  const patch = (change: Partial<typeof form>) => setForm((current) => ({ ...current, ...change }));
  const number = (value: string) => (value === '' ? null : Number(value));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await props.run(
      () =>
        saveCustomer(props.token, customer?.id ?? null, {
          ...form,
          paymentTermDays: number(form.paymentTermDays),
          creditLimit: number(form.creditLimit),
        }),
      'Client enregistré.',
    );
    if (saved) props.onClose();
  };
  return (
    <form className="panel" onSubmit={(event) => void submit(event)}>
      <div className="panel-toolbar">
        <h2>{customer ? customer.name : 'Nouveau client'}</h2>
        <button type="button" className="secondary-button" onClick={props.onClose}>Fermer</button>
      </div>
      <div className="form-grid">
        <label>Nom ou raison sociale<input required maxLength={200} value={form.name} onChange={(event) => patch({ name: event.target.value })} /></label>
        <label>
          Matricule fiscal
          <input maxLength={30} placeholder="1234567A/M/000" value={form.taxId} onChange={(event) => patch({ taxId: event.target.value })} />
          <small>Obligatoire sur la facture d’un client professionnel.</small>
        </label>
        <label>Téléphone<input maxLength={50} value={form.phone} onChange={(event) => patch({ phone: event.target.value })} /></label>
        <label>E-mail<input type="email" value={form.email} onChange={(event) => patch({ email: event.target.value })} /></label>
        <label className="form-wide">
          Adresse
          <input maxLength={300} value={form.address} onChange={(event) => patch({ address: event.target.value })} />
          <small>Nécessaire pour établir une facture.</small>
        </label>
        <label>
          Délai de paiement (jours)
          <input type="number" min="0" max="365" value={form.paymentTermDays} onChange={(event) => patch({ paymentTermDays: event.target.value })} />
        </label>
        <label>
          Plafond de crédit (TND)
          <input type="number" min="0" step="0.001" value={form.creditLimit} onChange={(event) => patch({ creditLimit: event.target.value })} />
          <small>Vide : pas de plafond.</small>
        </label>
        <label>
          Attestation de suspension de TVA
          <input maxLength={80} placeholder="Numéro" value={form.vatExemptionRef} onChange={(event) => patch({ vatExemptionRef: event.target.value })} />
        </label>
        <label>
          Valable jusqu’au
          <input type="date" value={form.vatExemptionUntil} onChange={(event) => patch({ vatExemptionUntil: event.target.value })} />
        </label>
        <label className="form-wide">Note<input maxLength={500} value={form.note} onChange={(event) => patch({ note: event.target.value })} /></label>
      </div>
      <label className="purchase-check">
        <input type="checkbox" checked={form.messagesConsentDay !== ''} onChange={(event) => patch({ messagesConsentDay: event.target.checked ? tunisDay() : '' })} /> Accepte de recevoir des messages
        {form.messagesConsentDay ? <small className="muted">&nbsp;depuis le {dayLabel(form.messagesConsentDay)}</small> : null}
      </label>
      {customer ? (
        <label className="purchase-check">
          <input type="checkbox" checked={form.isActive} onChange={(event) => patch({ isActive: event.target.checked })} /> Client actif
        </label>
      ) : null}
      <div className="modal-actions">
        <button type="submit" className="primary-button" disabled={props.saving}>Enregistrer</button>
      </div>
    </form>
  );
}

function Statement({ token, customer, fail, onClose }: Shared & { customer: CustomerAccountView; onClose: () => void }) {
  const [period, setPeriod] = useState(PERIOD_PRESETS[3]!.period);
  const [statement, setStatement] = useState<CustomerStatement | null>(null);
  useEffect(() => {
    if (!period.from || !period.to) return;
    let current = true;
    getCustomerStatement(token, customer.id, period).then((loaded) => {
      if (current) setStatement(loaded);
    }, fail);
    return () => {
      current = false;
    };
  }, [customer.id, fail, period, token]);
  return (
    <>
      <ReportPrintStyle />
      <section className="panel report-filters">
        <div className="panel-toolbar">
          <h2>{customer.name}</h2>
          <button type="button" className="secondary-button" onClick={onClose}>Fermer</button>
        </div>
        <PeriodFilter value={period} onChange={setPeriod} />
      </section>
      {statement ? (
        <ReportTable
          title={`Relevé ${customer.name} · du ${dayLabel(statement.from)} au ${dayLabel(statement.to)}`}
          fileName={`releve-client-${statement.from}-${statement.to}`}
          columns={[
            { header: 'Date', width: 12 },
            { header: 'Pièce', width: 16 },
            { header: 'Libellé', width: 42 },
            { header: 'Dû', format: 'money' },
            { header: 'Payé ou déduit', format: 'money' },
            { header: 'Solde', format: 'money' },
          ]}
          rows={[
            [dayLabel(statement.from), null, 'Solde de départ', null, null, statement.opening],
            ...statement.entries.map((entry) => [
              dayLabel(entry.day), entry.reference, entry.label, entry.debit || null, entry.credit || null, entry.balance,
            ]),
          ]}
          totals={['Solde', null, null, null, null, statement.closing]}
          empty=""
        />
      ) : null}
    </>
  );
}

const ALL = 'all';

function Prices(props: Shared & { customer: CustomerAccountView; onClose: () => void }) {
  const { token, customer, products, canEdit, saving, run, fail } = props;
  const [prices, setPrices] = useState<CustomerPriceView[] | null>(null);
  const [families, setFamilies] = useState<Array<{ id: string; name: string }>>([]);
  const [target, setTarget] = useState('');
  const [kind, setKind] = useState<'price' | 'discount'>('discount');
  const [value, setValue] = useState('');
  const [startDay, setStartDay] = useState('');
  const [endDay, setEndDay] = useState('');

  const load = useCallback(
    () => getCustomerPrices(token, customer.id).then(setPrices, fail),
    [customer.id, fail, token],
  );
  useEffect(() => {
    void load();
    if (canEdit) getFamilies(token).then(setFamilies, fail);
  }, [canEdit, fail, load, token]);

  const product = target.startsWith('p') ? Number(target.slice(1)) : null;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(
      () =>
        addCustomerPrice(token, customer.id, {
          productId: product,
          familyId: target.startsWith('f') ? target.slice(1) : null,
          kind: product === null ? 'discount' : kind,
          value: Number(value),
          startDay: startDay || null,
          endDay: endDay || null,
        }),
      'Prix convenu enregistré.',
    );
    if (!saved) return;
    setTarget('');
    setValue('');
    await load();
  };
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>Prix convenus · {customer.name}</h2>
          <p className="muted">
            Appliqués aux devis, commandes, livraisons et factures. La caisse garde ses prix habituels.
            Le prix de l’article passe avant la remise de sa famille, puis celle de tout le catalogue.
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={props.onClose}>Fermer</button>
      </div>
      <div className="table-scroll">
        <table>
          <thead><tr><th>Pour</th><th>Convention</th><th>Période</th><th>Actions</th></tr></thead>
          <tbody>
            {prices?.map((price) => (
              <tr key={price.id}>
                <td>{price.targetName ?? 'Tous les articles'}{price.familyId ? <small className="muted"> famille</small> : null}</td>
                <td>{price.kind === 'price' ? `${formatTnd(price.value)} HT` : `Remise de ${price.value} %`}</td>
                <td>
                  {price.startDay ? `du ${dayLabel(price.startDay)} ` : ''}
                  {price.endDay ? `au ${dayLabel(price.endDay)}` : price.startDay ? '' : 'Sans limite'}
                </td>
                <td>
                  {canEdit ? (
                    <button
                      type="button" className="text-button" disabled={saving}
                      onClick={() => void run(() => removeCustomerPrice(token, customer.id, price.id), 'Prix convenu supprimé.').then(load)}
                    >
                      Supprimer
                    </button>
                  ) : '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {prices?.length === 0 ? <p className="empty-state">Aucun prix convenu : ce client paie le prix de vente.</p> : null}
      {canEdit ? (
        <form onSubmit={(event) => void submit(event)}>
          <div className="form-grid stock-line">
            <label>
              Pour
              <select required value={target} onChange={(event) => setTarget(event.target.value)}>
                <option value="">Sélectionner</option>
                <option value={ALL}>Tous les articles</option>
                {families.length > 0 ? (
                  <optgroup label="Familles">
                    {families.map((family) => <option key={family.id} value={`f${family.id}`}>{family.name}</option>)}
                  </optgroup>
                ) : null}
                <optgroup label="Articles">
                  {products.map((candidate) => <option key={candidate.id} value={`p${candidate.id}`}>{candidate.name}</option>)}
                </optgroup>
              </select>
            </label>
            {product !== null ? (
              <label>
                Convention
                <select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
                  <option value="discount">Remise en %</option>
                  <option value="price">Prix fixe</option>
                </select>
              </label>
            ) : null}
            <label>
              {product !== null && kind === 'price' ? 'Prix HT (TND)' : 'Remise (%)'}
              <input
                type="number" required min="0" step={product !== null && kind === 'price' ? '0.001' : '0.01'}
                max={product !== null && kind === 'price' ? undefined : 100}
                value={value} onChange={(event) => setValue(event.target.value)}
              />
            </label>
            <label>Du (facultatif)<input type="date" value={startDay} onChange={(event) => setStartDay(event.target.value)} /></label>
            <label>Au (facultatif)<input type="date" min={startDay} value={endDay} onChange={(event) => setEndDay(event.target.value)} /></label>
          </div>
          <button type="submit" className="primary-button" disabled={saving}>Ajouter</button>
        </form>
      ) : null}
    </section>
  );
}

import { SupplierStatement, SupplierView, WITHHOLDING_OPERATIONS } from '@caisse/types';
import { FormEvent, useEffect, useState } from 'react';

import { dayLabel, PERIOD_PRESETS } from '../../lib/days';
import { getStatement, saveSupplier } from '../../lib/purchases-api';
import { formatTnd } from '../../lib/quantity';
import { PeriodFilter } from '../PeriodFilter';
import { ReportPrintStyle, ReportTable } from '../ReportTable';
import type { Shared } from './shared';

export function SuppliersTab(props: Shared) {
  const { suppliers, canEdit } = props;
  const [editing, setEditing] = useState<SupplierView | 'new' | null>(null);
  const [statementOf, setStatementOf] = useState<SupplierView | null>(null);

  if (editing) {
    return <SupplierForm {...props} supplier={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />;
  }
  if (statementOf) return <Statement {...props} supplier={statementOf} onClose={() => setStatementOf(null)} />;
  const owed = suppliers.reduce((total, supplier) => total + Math.round(supplier.balance * 1000), 0);
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>Fournisseurs</h2>
          <p className="muted">Solde total : {formatTnd(owed / 1000)}. Un solde négatif est une somme que le fournisseur nous doit.</p>
        </div>
        {canEdit ? <button type="button" className="primary-button" onClick={() => setEditing('new')}>+ Fournisseur</button> : null}
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr><th>Nom</th><th>Matricule fiscal</th><th>Téléphone</th><th className="number">Solde</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {suppliers.map((supplier) => (
              <tr key={supplier.id}>
                <td>{supplier.name}{supplier.isActive ? '' : ' (désactivé)'}</td>
                <td>{supplier.taxId ?? '—'}</td>
                <td>{supplier.phone ?? '—'}</td>
                <td className="number">{formatTnd(supplier.balance)}</td>
                <td>
                  <button type="button" className="text-button" onClick={() => setStatementOf(supplier)}>Relevé</button>
                  {canEdit ? <button type="button" className="text-button" onClick={() => setEditing(supplier)}>Modifier</button> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {suppliers.length === 0 ? <p className="empty-state">Aucun fournisseur.</p> : null}
    </section>
  );
}

function SupplierForm(props: Shared & { supplier: SupplierView | null; onClose: () => void }) {
  const { supplier } = props;
  const [form, setForm] = useState({
    name: supplier?.name ?? '',
    phone: supplier?.phone ?? '',
    email: supplier?.email ?? '',
    address: supplier?.address ?? '',
    taxId: supplier?.taxId ?? '',
    personType: supplier?.personType ?? '',
    nationalId: supplier?.nationalId ?? '',
    birthDay: supplier?.birthDay ?? '',
    activity: supplier?.activity ?? '',
    withholdingCode: supplier?.withholdingCode ?? '',
    paymentTermDays: String(supplier?.paymentTermDays ?? ''),
    note: supplier?.note ?? '',
    isActive: supplier?.isActive ?? true,
  });
  const patch = (change: Partial<typeof form>) => setForm((current) => ({ ...current, ...change }));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await props.run(
      () =>
        saveSupplier(props.token, supplier?.id ?? null, {
          ...form,
          personType: (form.personType || null) as SupplierView['personType'],
          paymentTermDays: form.paymentTermDays === '' ? null : Number(form.paymentTermDays),
        }),
      'Fournisseur enregistré.',
    );
    if (saved) props.onClose();
  };
  return (
    <form className="panel" onSubmit={(event) => void submit(event)}>
      <div className="panel-toolbar">
        <h2>{supplier ? supplier.name : 'Nouveau fournisseur'}</h2>
        <button type="button" className="secondary-button" onClick={props.onClose}>Fermer</button>
      </div>
      <div className="form-grid">
        <label>Nom ou raison sociale<input required maxLength={160} value={form.name} onChange={(event) => patch({ name: event.target.value })} /></label>
        <label>Activité<input maxLength={120} value={form.activity} onChange={(event) => patch({ activity: event.target.value })} /></label>
        <label>Téléphone<input maxLength={40} value={form.phone} onChange={(event) => patch({ phone: event.target.value })} /></label>
        <label>E-mail<input type="email" value={form.email} onChange={(event) => patch({ email: event.target.value })} /></label>
        <label className="form-wide">Adresse<input maxLength={300} value={form.address} onChange={(event) => patch({ address: event.target.value })} /></label>
        <label>
          Matricule fiscal
          <input maxLength={30} placeholder="1234567A/M/000" value={form.taxId} onChange={(event) => patch({ taxId: event.target.value })} />
        </label>
        <label>
          Type
          <select value={form.personType} onChange={(event) => patch({ personType: event.target.value as typeof form.personType })}>
            <option value="">Non précisé</option>
            <option value="PM">Personne morale (société)</option>
            <option value="PP">Personne physique</option>
          </select>
        </label>
        {form.personType === 'PP' && !form.taxId ? (
          <>
            <label>Carte d’identité<input inputMode="numeric" maxLength={8} value={form.nationalId} onChange={(event) => patch({ nationalId: event.target.value })} /></label>
            <label>Date de naissance<input type="date" value={form.birthDay} onChange={(event) => patch({ birthDay: event.target.value })} /></label>
          </>
        ) : null}
        <label>
          Délai de paiement (jours)
          <input type="number" min="0" max="365" value={form.paymentTermDays} onChange={(event) => patch({ paymentTermDays: event.target.value })} />
        </label>
        <label>
          Retenue à la source habituelle
          <select value={form.withholdingCode} onChange={(event) => patch({ withholdingCode: event.target.value })}>
            <option value="">Aucune</option>
            {WITHHOLDING_OPERATIONS.map((operation) => (
              <option key={operation.code} value={operation.code}>{operation.label}</option>
            ))}
          </select>
        </label>
        <label className="form-wide">Note<input maxLength={500} value={form.note} onChange={(event) => patch({ note: event.target.value })} /></label>
      </div>
      {supplier ? (
        <label className="purchase-check">
          <input type="checkbox" checked={form.isActive} onChange={(event) => patch({ isActive: event.target.checked })} /> Fournisseur actif
        </label>
      ) : null}
      <div className="modal-actions">
        <button type="submit" className="primary-button" disabled={props.saving}>Enregistrer</button>
      </div>
    </form>
  );
}

function Statement({ token, supplier, fail, onClose }: Shared & { supplier: SupplierView; onClose: () => void }) {
  const [period, setPeriod] = useState(PERIOD_PRESETS[3]!.period);
  const [statement, setStatement] = useState<SupplierStatement | null>(null);
  useEffect(() => {
    if (!period.from || !period.to) return;
    let current = true;
    getStatement(token, supplier.id, period).then((loaded) => {
      if (current) setStatement(loaded);
    }, fail);
    return () => {
      current = false;
    };
  }, [fail, period, supplier.id, token]);
  return (
    <>
      <ReportPrintStyle />
      <section className="panel report-filters">
        <div className="panel-toolbar">
          <h2>{supplier.name}</h2>
          <button type="button" className="secondary-button" onClick={onClose}>Fermer</button>
        </div>
        <PeriodFilter value={period} onChange={setPeriod} />
      </section>
      {statement ? (
        <ReportTable
          title={`Relevé ${supplier.name} · du ${dayLabel(statement.from)} au ${dayLabel(statement.to)}`}
          fileName={`releve-fournisseur-${statement.from}-${statement.to}`}
          columns={[
            { header: 'Date', width: 12 },
            { header: 'Pièce', width: 12 },
            { header: 'Libellé', width: 42 },
            { header: 'Payé ou déduit', format: 'money' },
            { header: 'Dû', format: 'money' },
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

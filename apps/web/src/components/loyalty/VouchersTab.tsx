import type { VoucherView } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { tunisDay } from '../../lib/days';
import { getVouchers, offerVoucher } from '../../lib/loyalty-api';
import { newId } from '../../lib/quantity';
import { CustomerSelect } from '../selling/shared';
import { Shared, VoucherTable } from './shared';

const blank = () => ({ id: newId(), amount: '', customerId: '' as number | '', expiresDay: tunisDay(90), note: '' });

export function VouchersTab(props: Shared) {
  const { token, fail } = props;
  const [vouchers, setVouchers] = useState<VoucherView[] | null>(null);
  const [code, setCode] = useState('');
  const [form, setForm] = useState<ReturnType<typeof blank> | null>(null);
  const load = useCallback(() => {
    getVouchers(token, code.trim()).then(setVouchers, fail);
  }, [code, fail, token]);
  useEffect(() => {
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [load]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    const saved = await props.run(
      () => offerVoucher(token, {
        ...form, amount: Number(form.amount), customerId: form.customerId || null, expiresDay: form.expiresDay || null,
      }),
      'Bon créé.',
    );
    if (saved) {
      setForm(null);
      load();
    }
  };
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>Bons d’achat</h2>
          <p className="muted">Un bon se présente à la caisse et peut servir en plusieurs fois. Un crédit magasin naît d’un retour rendu en « Bon d’achat ».</p>
        </div>
        {props.canEdit ? <button type="button" className="primary-button" onClick={() => setForm(form ? null : blank())}>{form ? 'Fermer' : '+ Bon offert'}</button> : null}
      </div>
      {form ? (
        <form className="form-grid" onSubmit={(event) => void submit(event)}>
          <label>Montant (TND)<input required type="number" min="0.001" step="0.001" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></label>
          <label>Client<CustomerSelect customers={props.customers} value={form.customerId} all="Au porteur" onChange={(customerId) => setForm({ ...form, customerId })} /></label>
          <label>Valable jusqu’au<input type="date" min={tunisDay()} value={form.expiresDay} onChange={(event) => setForm({ ...form, expiresDay: event.target.value })} /><small>Vide : sans fin.</small></label>
          <label>Motif<input required maxLength={200} placeholder="Geste commercial" value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></label>
          <div className="report-actions"><button type="submit" className="primary-button" disabled={props.saving}>Créer le bon</button></div>
        </form>
      ) : null}
      <div className="form-grid">
        <label>Rechercher un code<input value={code} inputMode="numeric" placeholder="99…" onChange={(event) => setCode(event.target.value)} /></label>
      </div>
      {vouchers ? <VoucherTable {...props} vouchers={vouchers} withCustomer onChange={load} /> : <p className="muted">Chargement…</p>}
      {vouchers?.length === 300 ? <p className="muted">Les 300 derniers bons sont affichés : cherchez un code pour les autres.</p> : null}
    </section>
  );
}

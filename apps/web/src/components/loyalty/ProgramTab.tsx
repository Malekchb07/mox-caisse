import { FormEvent, useState } from 'react';

import { saveLoyaltyProgram } from '../../lib/loyalty-api';
import { formatTnd } from '../../lib/quantity';
import type { Shared } from './shared';

export function ProgramTab(props: Shared) {
  const { program, isOwner } = props;
  const [form, setForm] = useState({
    isActive: program.isActive,
    amountPerPoint: String(program.amountPerPoint),
    pointsPerVoucher: String(program.pointsPerVoucher),
    voucherValue: String(program.voucherValue),
    voucherDays: String(program.voucherDays ?? ''),
    pointsMonths: String(program.pointsMonths ?? ''),
    storeCreditDays: String(program.storeCreditDays ?? ''),
  });
  const field = (key: Exclude<keyof typeof form, 'isActive'>, label: string, hint: string, extra: { step?: string; min?: string; required?: boolean }) => (
    <label>
      {label}
      <input type="number" min="1" step="1" {...extra} disabled={!isOwner} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
      <small>{hint}</small>
    </label>
  );
  const optional = (value: string) => (value === '' ? null : Number(value));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await props.run(
      () => saveLoyaltyProgram(props.token, {
        isActive: form.isActive,
        amountPerPoint: Number(form.amountPerPoint),
        pointsPerVoucher: Number(form.pointsPerVoucher),
        voucherValue: Number(form.voucherValue),
        voucherDays: optional(form.voucherDays),
        pointsMonths: optional(form.pointsMonths),
        storeCreditDays: optional(form.storeCreditDays),
      }),
      'Réglages enregistrés.',
    );
    if (saved) props.setProgram(saved);
  };
  const spend = Number(form.amountPerPoint) * Number(form.pointsPerVoucher);
  const money = { min: '0.001', step: '0.001', required: true };
  return (
    <form className="panel" onSubmit={(event) => void submit(event)}>
      <h2>Programme de fidélité</h2>
      <p className="muted">
        {spend > 0 ? `Le client reçoit ${formatTnd(Number(form.voucherValue))} pour ${formatTnd(spend)} d’achats, soit ${((Number(form.voucherValue) / spend) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 2 })} %.` : ''}
        {isOwner ? '' : ' Seul le propriétaire change ces réglages.'}
      </p>
      <label className="purchase-check">
        <input type="checkbox" disabled={!isOwner} checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} /> Donner des points à chaque achat d’un client enregistré
      </label>
      <div className="form-grid">
        {field('amountPerPoint', 'Achat qui donne 1 point (TND)', 'La part payée avec un bon n’en donne pas.', money)}
        {field('pointsPerVoucher', 'Points à échanger', 'Pour obtenir un bon.', { required: true })}
        {field('voucherValue', 'Valeur du bon (TND)', 'Un changement vaut pour les prochains bons.', money)}
        {field('voucherDays', 'Validité du bon (jours)', 'Vide : sans fin.', {})}
        {field('pointsMonths', 'Validité des points (mois)', 'Vide : sans fin. Compte à partir de l’achat.', {})}
        {field('storeCreditDays', 'Validité d’un crédit magasin (jours)', 'Vide : sans fin.', {})}
      </div>
      <p className="muted">
        Activer le programme ajoute le mode de paiement « Bon d’achat » à la caisse. La TVA de la vente reste entière :
        faites valider ce choix par votre expert-comptable.
      </p>
      {isOwner ? <div className="modal-actions"><button type="submit" className="primary-button" disabled={props.saving}>Enregistrer</button></div> : null}
    </form>
  );
}

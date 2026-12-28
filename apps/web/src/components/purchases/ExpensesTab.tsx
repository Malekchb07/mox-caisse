import { EXPENSE_CATEGORIES, ExpenseView, SUPPLIER_PAYMENT_LABELS, SupplierPaymentMethod } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { dayLabel, PERIOD_PRESETS, tunisDay } from '../../lib/days';
import { cancelExpense, createExpense, getExpenses } from '../../lib/purchases-api';
import { formatTnd, newId } from '../../lib/quantity';
import { downloadXlsx } from '../../lib/xlsx';
import { PeriodFilter } from '../PeriodFilter';
import { isCash, MethodSelect, Shared, StatusPill, VAT_RATES } from './shared';

const emptyForm = () => ({
  id: newId(), day: tunisDay(), category: '', label: '', beneficiary: '', method: 'drawer' as SupplierPaymentMethod,
  bankReference: '', amount: '', vatRate: 0, note: '',
});

export function ExpensesTab({ token, canEdit, saving, run, fail }: Shared) {
  const [period, setPeriod] = useState(PERIOD_PRESETS[3]!.period);
  const [expenses, setExpenses] = useState<ExpenseView[] | null>(null);
  const [form, setForm] = useState(emptyForm);
  const patch = (change: Partial<typeof form>) => setForm((current) => ({ ...current, ...change }));

  const load = useCallback(async () => {
    if (period.from && period.to) await getExpenses(token, period).then(setExpenses, fail);
  }, [fail, period, token]);
  useEffect(() => {
    void load();
  }, [load]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(() => createExpense(token, { ...form, amount: Number(form.amount) }), 'Dépense enregistrée.');
    if (saved) setForm(emptyForm());
    await load();
  };
  const active = expenses?.filter((expense) => expense.status === 'active') ?? [];
  const total = active.reduce((sum, expense) => sum + Math.round(expense.amount * 1000), 0) / 1000;
  return (
    <>
      {canEdit ? (
        <form className="panel" onSubmit={(event) => void submit(event)}>
          <h2>Nouvelle dépense</h2>
          <p className="muted">
            Pour une dépense payée tout de suite. Un loyer ou des honoraires soumis à retenue se saisissent
            comme une facture fournisseur, avec une ligne « Autre ».
          </p>
          <div className="form-grid stock-line">
            <label>Date<input type="date" required max={tunisDay()} value={form.day} onChange={(event) => patch({ day: event.target.value })} /></label>
            <label>
              Catégorie
              <input required list="expense-categories" maxLength={60} value={form.category} onChange={(event) => patch({ category: event.target.value })} />
              <datalist id="expense-categories">
                {[...new Set([...EXPENSE_CATEGORIES, ...(expenses ?? []).map((expense) => expense.category)])].map((category) => (
                  <option key={category} value={category} />
                ))}
              </datalist>
            </label>
            <label>Libellé<input required maxLength={200} value={form.label} onChange={(event) => patch({ label: event.target.value })} /></label>
            <label>Bénéficiaire<input maxLength={160} value={form.beneficiary} onChange={(event) => patch({ beneficiary: event.target.value })} /></label>
            <label>Montant TTC (TND)<input type="number" required min="0.001" step="0.001" value={form.amount} onChange={(event) => patch({ amount: event.target.value })} /></label>
            <label>
              TVA comprise
              <select value={form.vatRate} onChange={(event) => patch({ vatRate: Number(event.target.value) })}>
                {VAT_RATES.map((rate) => <option key={rate} value={rate}>{rate} %</option>)}
              </select>
            </label>
            <label>Payé par<MethodSelect value={form.method} onChange={(method) => patch({ method })} /></label>
            {isCash(form.method) ? null : (
              <label>Référence bancaire<input maxLength={60} value={form.bankReference} onChange={(event) => patch({ bankReference: event.target.value })} /></label>
            )}
          </div>
          <div className="modal-actions"><button type="submit" className="primary-button" disabled={saving}>Enregistrer la dépense</button></div>
        </form>
      ) : null}
      <section className="panel purchase-section">
        <div className="panel-toolbar">
          <h2>Dépenses : {formatTnd(total)}</h2>
          <button
            type="button" className="secondary-button" disabled={active.length === 0}
            onClick={() =>
              downloadXlsx(
                `depenses-${period.from}-${period.to}`,
                [
                  { header: 'Date', width: 12 }, { header: 'Pièce', width: 12 }, { header: 'Catégorie' }, { header: 'Libellé', width: 34 },
                  { header: 'Bénéficiaire' }, { header: 'Payé par' }, { header: 'TVA', format: 'money' }, { header: 'Montant TTC', format: 'money' },
                ],
                active.map((row) => [dayLabel(row.day), row.reference, row.category, row.label, row.beneficiary, SUPPLIER_PAYMENT_LABELS[row.method], row.vatAmount, row.amount]),
              )
            }
          >
            Exporter vers Excel
          </button>
        </div>
        <PeriodFilter value={period} onChange={setPeriod} />
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>Pièce</th><th>Date</th><th>Catégorie</th><th>Libellé</th><th>Payé par</th><th className="number">Montant TTC</th><th>État</th><th>Action</th></tr>
            </thead>
            <tbody>
              {expenses?.map((expense) => (
                <tr key={expense.id}>
                  <td>{expense.reference}</td>
                  <td>{dayLabel(expense.day)}</td>
                  <td>{expense.category}</td>
                  <td>{expense.label}{expense.beneficiary ? ` · ${expense.beneficiary}` : ''}</td>
                  <td>{SUPPLIER_PAYMENT_LABELS[expense.method]}</td>
                  <td className="number">{formatTnd(expense.amount)}</td>
                  <td><StatusPill status={expense.status} /></td>
                  <td>
                    {canEdit && expense.status === 'active' ? (
                      <button
                        type="button" className="text-button" disabled={saving}
                        onClick={() => {
                          if (window.confirm(`Annuler ${expense.reference} ?`)) {
                            void run(() => cancelExpense(token, expense.id), `${expense.reference} annulée.`).then(load);
                          }
                        }}
                      >
                        Annuler
                      </button>
                    ) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {expenses?.length === 0 ? <p className="empty-state">Aucune dépense sur cette période.</p> : null}
      </section>
    </>
  );
}

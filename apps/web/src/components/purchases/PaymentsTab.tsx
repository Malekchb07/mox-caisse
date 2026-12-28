import {
  PaymentPreview,
  PurchaseView,
  SUPPLIER_PAYMENT_LABELS,
  SupplierPaymentMethod,
  SupplierPaymentView,
  SupplierSchedule,
  WithholdingSettings,
} from '@caisse/types';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';

import { dayLabel, tunisDay } from '../../lib/days';
import {
  allocateAdvance,
  cancelPayment,
  createPayment,
  getPayments,
  getPurchases,
  getSchedule,
  getWithholdingSettings,
  PaymentInput,
  previewPayment,
  setPaymentCleared,
} from '../../lib/purchases-api';
import { errorMessage, formatTnd, newId } from '../../lib/quantity';
import { hasDueDay, MethodSelect, Shared, StatusPill, SupplierSelect, VAT_RATES } from './shared';

export function PaymentsTab(props: Shared & { payingSupplier: string }) {
  const { token, suppliers, canEdit, saving, run, fail } = props;
  const [creating, setCreating] = useState(Boolean(props.payingSupplier));
  const [supplierId, setSupplierId] = useState(props.payingSupplier);
  const [payments, setPayments] = useState<SupplierPaymentView[] | null>(null);
  const [allocating, setAllocating] = useState<string | null>(null);

  const load = useCallback(
    () => getPayments(token, supplierId).then(setPayments, fail),
    [fail, supplierId, token],
  );
  useEffect(() => {
    if (!creating) void load();
  }, [creating, load]);
  const act = async (action: () => Promise<unknown>, success: string) => {
    await run(action, success);
    await load();
  };

  if (creating) {
    return <PaymentForm {...props} supplierId={supplierId} onClose={() => setCreating(false)} />;
  }
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <h2>Règlements</h2>
        {canEdit ? (
          <button type="button" className="primary-button" disabled={suppliers.length === 0} onClick={() => setCreating(true)}>+ Règlement</button>
        ) : null}
      </div>
      <div className="form-grid stock-line">
        <label>
          Fournisseur
          <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} all="Tous les fournisseurs" />
        </label>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Règlement</th><th>Date</th><th>Fournisseur</th><th>Mode</th><th className="number">Versé</th>
              <th className="number">Retenue</th><th>Imputé sur</th><th>État</th><th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {payments?.map((payment) => (
              <tr key={payment.id}>
                <td>{payment.reference}{payment.type === 'refund' ? <small className="muted"> reçu</small> : null}</td>
                <td>{dayLabel(payment.day)}</td>
                <td>{payment.supplier.name}</td>
                <td>
                  {SUPPLIER_PAYMENT_LABELS[payment.method]}
                  {payment.bankReference ? ` n° ${payment.bankReference}` : ''}
                  {payment.dueDay ? <small className="muted"> {payment.clearedDay ? `débité le ${dayLabel(payment.clearedDay)}` : `échéance ${dayLabel(payment.dueDay)}`}</small> : null}
                </td>
                <td className="number">{formatTnd(payment.amount)}</td>
                <td className="number">{payment.certificate ? `${formatTnd(payment.withheld)}` : '—'}</td>
                <td>
                  {payment.settlements.map((row) => row.document.supplierReference ?? row.document.reference).join(', ')}
                  {payment.unallocated ? <small className="muted"> Avance : {formatTnd(payment.unallocated)}</small> : null}
                </td>
                <td><StatusPill status={payment.status} /></td>
                <td>
                  {canEdit && payment.status === 'active' ? (
                    <>
                      {payment.unallocated ? (
                        <button type="button" className="text-button" onClick={() => setAllocating(allocating === payment.id ? null : payment.id)}>Imputer</button>
                      ) : null}
                      {payment.dueDay ? (
                        <button
                          type="button" className="text-button" disabled={saving}
                          onClick={() => void act(
                            () => setPaymentCleared(token, payment.id, payment.clearedDay ? null : tunisDay()),
                            payment.clearedDay ? 'Pointage retiré.' : 'Débit bancaire pointé.',
                          )}
                        >
                          {payment.clearedDay ? 'Dépointer' : 'Débité'}
                        </button>
                      ) : null}
                      {payment.clearedDay ? null : (
                        <button
                          type="button" className="text-button" disabled={saving}
                          onClick={() => {
                            if (window.confirm(`Annuler ${payment.reference} ? Les factures redeviendront dues.`)) {
                              void act(() => cancelPayment(token, payment.id), `${payment.reference} annulé.`);
                            }
                          }}
                        >
                          Annuler
                        </button>
                      )}
                    </>
                  ) : '—'}
                  {allocating === payment.id ? (
                    <AdvanceForm
                      {...props}
                      payment={payment}
                      onSubmit={(documentId, amount) => {
                        setAllocating(null);
                        void act(() => allocateAdvance(token, payment.id, { documentId, amount }), 'Avance imputée.');
                      }}
                    />
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {payments?.length === 0 ? <p className="empty-state">Aucun règlement.</p> : null}
    </section>
  );
}

type OpenDocument = { id: string; label: string; dueDay: string | null; open: number };

const openInvoices = (schedule: SupplierSchedule, supplierId: string): OpenDocument[] =>
  schedule.invoices
    .filter((invoice) => invoice.supplier.id === supplierId)
    .map(({ id, reference, supplierReference, dueDay, open }) => ({
      id, dueDay, open, label: supplierReference ? `${supplierReference} (${reference})` : reference,
    }));
const openCredits = (documents: PurchaseView[]): OpenDocument[] =>
  documents
    .filter((document) => document.open > 0)
    .map(({ id, reference, supplierReference, open }) => ({
      id, open, dueDay: null, label: supplierReference ? `${supplierReference} (${reference})` : reference,
    }));

function AdvanceForm(props: Shared & { payment: SupplierPaymentView; onSubmit: (documentId: string, amount: number) => void }) {
  const { token, payment, fail } = props;
  const [invoices, setInvoices] = useState<OpenDocument[] | null>(null);
  const [documentId, setDocumentId] = useState('');
  const [amount, setAmount] = useState('');
  useEffect(() => {
    getSchedule(token).then((schedule) => setInvoices(openInvoices(schedule, payment.supplier.id)), fail);
  }, [fail, payment.supplier.id, token]);
  if (invoices?.length === 0) return <p className="muted">Aucune facture à payer.</p>;
  return (
    <form
      className="form-grid"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit(documentId, Number(amount));
      }}
    >
      <label>
        Facture
        <select
          required value={documentId}
          onChange={(event) => {
            const invoice = invoices?.find((row) => row.id === event.target.value);
            setDocumentId(event.target.value);
            setAmount(invoice ? Math.min(invoice.open, payment.unallocated).toFixed(3) : '');
          }}
        >
          <option value="">Sélectionner</option>
          {invoices?.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.label}</option>)}
        </select>
      </label>
      <label>
        Montant
        <input type="number" required min="0.001" step="0.001" max={payment.unallocated} value={amount} onChange={(event) => setAmount(event.target.value)} />
      </label>
      <button type="submit" className="secondary-button" disabled={props.saving}>Imputer l’avance</button>
    </form>
  );
}

const AUTO = 'auto';
const NONE = 'none';

function PaymentForm(props: Shared & { onClose: () => void; supplierId: string }) {
  const { token, suppliers, saving, fail } = props;
  const [id] = useState(newId);
  const [type, setType] = useState<'payment' | 'refund'>('payment');
  const [supplierId, setSupplierId] = useState(props.supplierId);
  const [documents, setDocuments] = useState<OpenDocument[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [advance, setAdvance] = useState('');
  const [advanceVatRate, setAdvanceVatRate] = useState(19);
  const [day, setDay] = useState(tunisDay());
  const [method, setMethod] = useState<SupplierPaymentMethod>('safe');
  const [bankReference, setBankReference] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [note, setNote] = useState('');
  const [withholding, setWithholding] = useState(AUTO);
  const [settings, setSettings] = useState<WithholdingSettings | null>(null);
  const [preview, setPreview] = useState<PaymentPreview | null>(null);
  const [previewError, setPreviewError] = useState('');

  useEffect(() => {
    getWithholdingSettings(token).then(setSettings, fail);
  }, [fail, token]);
  useEffect(() => {
    setAmounts({});
    setDocuments([]);
    if (!supplierId) return;
    let current = true;
    const load =
      type === 'payment'
        ? getSchedule(token).then((schedule) => openInvoices(schedule, supplierId))
        : getPurchases(token, { type: 'credit_note', supplierId }).then(openCredits);
    load.then((rows) => {
      if (current) setDocuments(rows);
    }, fail);
    return () => {
      current = false;
    };
  }, [fail, supplierId, token, type]);

  const input = useMemo((): PaymentInput | null => {
    const allocations = documents
      .map((document) => ({ documentId: document.id, amount: Number(amounts[document.id]) || 0 }))
      .filter((row) => row.amount > 0);
    const extra = type === 'payment' ? Number(advance) || 0 : 0;
    const gross =
      (allocations.reduce((total, row) => total + Math.round(row.amount * 1000), 0) + Math.round(extra * 1000)) / 1000;
    if (!supplierId || !day || gross <= 0) return null;
    return {
      supplierId, type, gross, day, allocations,
      ...(withholding === AUTO || type === 'refund' ? {} : { withholdingCode: withholding === NONE ? null : withholding }),
      ...(extra > 0 ? { advanceVatRate } : {}),
    };
  }, [advance, advanceVatRate, amounts, day, documents, supplierId, type, withholding]);

  // Le serveur fait le calcul : l'aperçu est exactement ce qui sera enregistré.
  useEffect(() => {
    setPreview(null);
    setPreviewError('');
    if (!input) return;
    let current = true;
    const timer = setTimeout(() => {
      previewPayment(token, input).then(
        (result) => {
          if (current) setPreview(result);
        },
        (error) => {
          if (current) setPreviewError(errorMessage(error, 'Calcul impossible.'));
        },
      );
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [input, token]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!input || !preview) return;
    const saved = await props.run(
      () => createPayment(token, { ...input, id, method, bankReference, dueDay: hasDueDay(method) ? dueDay : '', note, expectedNet: preview.net }),
      type === 'payment' ? 'Règlement enregistré.' : 'Remboursement enregistré.',
    );
    if (saved) props.onClose();
  };
  return (
    <form className="panel" onSubmit={(event) => void submit(event)}>
      <div className="panel-toolbar">
        <h2>{type === 'payment' ? 'Régler un fournisseur' : 'Remboursement reçu d’un fournisseur'}</h2>
        <button type="button" className="secondary-button" onClick={props.onClose}>Fermer</button>
      </div>
      <div className="form-grid stock-line">
        <label>
          Opération
          <select value={type} onChange={(event) => setType(event.target.value as typeof type)}>
            <option value="payment">Je paie le fournisseur</option>
            <option value="refund">Il me rembourse un avoir</option>
          </select>
        </label>
        <label>
          Fournisseur
          <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} />
        </label>
        <label>
          Date
          <input type="date" required max={tunisDay()} value={day} onChange={(event) => setDay(event.target.value)} />
        </label>
        <label>
          Mode
          <MethodSelect value={method} onChange={setMethod} />
        </label>
        {method === 'safe' || method === 'drawer' ? null : (
          <label>
            {method === 'check' ? 'N° du chèque' : method === 'bill' ? 'N° de la traite' : 'Référence bancaire'}
            <input required={hasDueDay(method)} maxLength={60} value={bankReference} onChange={(event) => setBankReference(event.target.value)} />
          </label>
        )}
        {hasDueDay(method) ? (
          <label>Échéance<input type="date" value={dueDay} onChange={(event) => setDueDay(event.target.value)} /></label>
        ) : null}
      </div>

      {documents.length > 0 ? (
        <div className="table-scroll">
          <table className="purchase-lines">
            <thead>
              <tr><th>{type === 'payment' ? 'Facture' : 'Avoir'}</th><th>Échéance</th><th className="number">Reste</th><th>Montant à solder</th><th aria-label="Tout" /></tr>
            </thead>
            <tbody>
              {documents.map((document) => (
                <tr key={document.id}>
                  <td>{document.label}</td>
                  <td>{document.dueDay ? dayLabel(document.dueDay) : '—'}</td>
                  <td className="number">{formatTnd(document.open)}</td>
                  <td>
                    <input
                      aria-label={`Montant pour ${document.label}`} type="number" min="0" step="0.001" max={document.open}
                      value={amounts[document.id] ?? ''}
                      onChange={(event) => setAmounts((current) => ({ ...current, [document.id]: event.target.value }))}
                    />
                  </td>
                  <td>
                    <button type="button" className="text-button" onClick={() => setAmounts((current) => ({ ...current, [document.id]: document.open.toFixed(3) }))}>Tout</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : supplierId ? (
        <div className="notice">
          {type === 'payment' ? 'Aucune facture à payer : le montant saisi sera une avance.' : 'Aucun avoir disponible chez ce fournisseur.'}
        </div>
      ) : null}

      <div className="purchase-footer">
        <div className="form-grid stock-line">
          {type === 'payment' ? (
            <label>
              Avance sans facture (TND)
              <input type="number" min="0" step="0.001" value={advance} onChange={(event) => setAdvance(event.target.value)} />
            </label>
          ) : null}
          {settings?.enabled && type === 'payment' ? (
            <label>
              Retenue à la source
              <select value={withholding} onChange={(event) => setWithholding(event.target.value)}>
                <option value={AUTO}>Selon le fournisseur et le seuil</option>
                <option value={NONE}>Aucune</option>
                {settings.operations.map((operation) => (
                  <option key={operation.code} value={operation.code}>{operation.rate} % · {operation.label}</option>
                ))}
              </select>
            </label>
          ) : null}
          {settings?.enabled && Number(advance) > 0 && type === 'payment' ? (
            <label>
              TVA de l’avance
              <select value={advanceVatRate} onChange={(event) => setAdvanceVatRate(Number(event.target.value))}>
                {VAT_RATES.map((rate) => <option key={rate} value={rate}>{rate} %</option>)}
              </select>
            </label>
          ) : null}
          <label>Note<input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        </div>
        {preview ? (
          <dl className="purchase-totals" aria-live="polite">
            <dt>Montant soldé</dt><dd>{formatTnd(preview.gross)}</dd>
            {preview.withholding ? <><dt>Retenue {preview.withholding.rate} %</dt><dd>− {formatTnd(preview.withheld)}</dd></> : null}
            <dt><strong>{type === 'payment' ? 'Net à verser' : 'À recevoir'}</strong></dt><dd><strong>{formatTnd(preview.net)}</strong></dd>
          </dl>
        ) : null}
      </div>
      {previewError ? <div className="notice error-notice">{previewError}</div> : null}
      {preview && settings?.enabled && type === 'payment' ? <div className="notice">{preview.explanation}</div> : null}
      <div className="modal-actions">
        <button type="submit" className="primary-button" disabled={saving || !preview}>
          {type === 'payment' ? 'Enregistrer le règlement' : 'Enregistrer le remboursement'}
        </button>
      </div>
    </form>
  );
}

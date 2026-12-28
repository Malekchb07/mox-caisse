import {
  CustomerPaymentView,
  isCustomerCredit,
  SUPPLIER_PAYMENT_LABELS,
  SupplierPaymentMethod,
} from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { dayLabel, tunisDay } from '../../lib/days';
import { formatTnd, newId } from '../../lib/quantity';
import {
  allocateCustomerPayment,
  cancelCustomerPayment,
  createCustomerPayment,
  getCustomerPayments,
  getCustomerSchedule,
  getSalesDocuments,
  setCustomerPaymentCleared,
} from '../../lib/selling-api';
import { hasDueDay, isCash, MethodSelect, StatusPill } from '../purchases/shared';
import { CustomerSelect, Shared } from './shared';

type OpenDocument = { id: string; label: string; dueDay: string | null; open: number };

/** Ce que doit un client, ou les avoirs qu'on peut lui rembourser. */
async function openDocuments(token: string, customerId: number, type: 'payment' | 'refund'): Promise<OpenDocument[]> {
  if (type === 'refund') {
    return (await getSalesDocuments(token, { customerId }))
      .filter((document) => isCustomerCredit(document.type) && document.open > 0)
      .map(({ id, reference, open }) => ({ id, open, dueDay: null, label: reference }));
  }
  return (await getCustomerSchedule(token)).documents
    .filter((document) => document.customer.id === customerId)
    .map(({ id, reference, open, dueDay }) => ({ id, open, dueDay, label: reference }));
}

export function PaymentsTab(props: Shared & { paying: number | '' }) {
  const { token, customers, canEdit, saving, run, fail } = props;
  const [creating, setCreating] = useState(props.paying !== '');
  const [customerId, setCustomerId] = useState<number | ''>(props.paying);
  const [payments, setPayments] = useState<CustomerPaymentView[] | null>(null);
  const [allocating, setAllocating] = useState<string | null>(null);

  const load = useCallback(
    () => getCustomerPayments(token, customerId || undefined).then(setPayments, fail),
    [customerId, fail, token],
  );
  useEffect(() => {
    if (!creating) void load();
  }, [creating, load]);
  const act = async (action: () => Promise<unknown>, success: string) => {
    await run(action, success);
    await load();
  };

  if (creating) return <PaymentForm {...props} customerId={customerId} onClose={() => setCreating(false)} />;
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <h2>Règlements des clients</h2>
        {canEdit ? (
          <button type="button" className="primary-button" disabled={customers.length === 0} onClick={() => setCreating(true)}>+ Règlement</button>
        ) : null}
      </div>
      <div className="form-grid stock-line">
        <label>
          Client
          <CustomerSelect customers={customers} value={customerId} onChange={setCustomerId} all="Tous les clients" />
        </label>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Règlement</th><th>Date</th><th>Client</th><th>Mode</th><th className="number">Montant</th>
              <th className="number">Retenue</th><th>Imputé sur</th><th>État</th><th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {payments?.map((payment) => (
              <tr key={payment.id}>
                <td>{payment.reference}{payment.type === 'refund' ? <small className="muted"> rendu</small> : null}</td>
                <td>{dayLabel(payment.day)}</td>
                <td>{payment.customer.name}</td>
                <td>
                  {SUPPLIER_PAYMENT_LABELS[payment.method]}
                  {payment.bankReference ? ` n° ${payment.bankReference}` : ''}
                  {payment.bankName ? `, ${payment.bankName}` : ''}
                  {payment.dueDay ? <small className="muted"> {payment.clearedDay ? `encaissé le ${dayLabel(payment.clearedDay)}` : `échéance ${dayLabel(payment.dueDay)}`}</small> : null}
                </td>
                <td className="number">{formatTnd(payment.amount)}</td>
                <td className="number">
                  {payment.withheld ? <>{formatTnd(payment.withheld)}<small className="muted"> n° {payment.withholdingReference}</small></> : '—'}
                </td>
                <td>
                  {payment.settlements.map((row) => row.document.reference).join(', ')}
                  {payment.unallocated ? <small className="muted"> Acompte : {formatTnd(payment.unallocated)}</small> : null}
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
                            () => setCustomerPaymentCleared(token, payment.id, payment.clearedDay ? null : tunisDay()),
                            payment.clearedDay ? 'Pointage retiré.' : 'Encaissement bancaire pointé.',
                          )}
                        >
                          {payment.clearedDay ? 'Dépointer' : 'Encaissé'}
                        </button>
                      ) : null}
                      {payment.clearedDay ? null : (
                        <button
                          type="button" className="text-button" disabled={saving}
                          onClick={() => {
                            if (window.confirm(`Annuler ${payment.reference} ? Les pièces réglées redeviendront dues.`)) {
                              void act(() => cancelCustomerPayment(token, payment.id), `${payment.reference} annulé.`);
                            }
                          }}
                        >
                          {payment.dueDay ? 'Impayé ou annulé' : 'Annuler'}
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
                        void act(() => allocateCustomerPayment(token, payment.id, { documentId, amount }), 'Acompte imputé.');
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

function AdvanceForm(props: Shared & { payment: CustomerPaymentView; onSubmit: (documentId: string, amount: number) => void }) {
  const { token, payment, fail } = props;
  const [documents, setDocuments] = useState<OpenDocument[] | null>(null);
  const [documentId, setDocumentId] = useState('');
  const [amount, setAmount] = useState('');
  useEffect(() => {
    openDocuments(token, payment.customer.id, payment.type).then(setDocuments, fail);
  }, [fail, payment.customer.id, payment.type, token]);
  if (documents?.length === 0) return <p className="muted">Rien à régler pour ce client.</p>;
  return (
    <form
      className="form-grid"
      onSubmit={(event) => {
        event.preventDefault();
        props.onSubmit(documentId, Number(amount));
      }}
    >
      <label>
        Pièce
        <select
          required value={documentId}
          onChange={(event) => {
            const document = documents?.find((row) => row.id === event.target.value);
            setDocumentId(event.target.value);
            setAmount(document ? Math.min(document.open, payment.unallocated).toFixed(3) : '');
          }}
        >
          <option value="">Sélectionner</option>
          {documents?.map((document) => (
            <option key={document.id} value={document.id}>{document.label} · reste {formatTnd(document.open)}</option>
          ))}
        </select>
      </label>
      <label>
        Montant
        <input type="number" required min="0.001" step="0.001" max={payment.unallocated} value={amount} onChange={(event) => setAmount(event.target.value)} />
      </label>
      <button type="submit" className="secondary-button" disabled={props.saving}>Imputer l’acompte</button>
    </form>
  );
}

const toMillimes = (value: string) => Math.round((Number(value) || 0) * 1000);

function PaymentForm(props: Shared & { customerId: number | ''; onClose: () => void }) {
  const { token, customers, saving, fail } = props;
  const [id] = useState(newId);
  const [type, setType] = useState<'payment' | 'refund'>('payment');
  const [customerId, setCustomerId] = useState(props.customerId);
  const [documents, setDocuments] = useState<OpenDocument[] | null>(null);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [advance, setAdvance] = useState('');
  const [withheld, setWithheld] = useState('');
  const [withholdingReference, setWithholdingReference] = useState('');
  const [day, setDay] = useState(tunisDay());
  const [method, setMethod] = useState<SupplierPaymentMethod>('safe');
  const [bankReference, setBankReference] = useState('');
  const [bankName, setBankName] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [note, setNote] = useState('');

  useEffect(() => {
    setAmounts({});
    setDocuments(null);
    if (!customerId) return;
    let current = true;
    openDocuments(token, customerId, type).then((rows) => {
      if (current) setDocuments(rows);
    }, fail);
    return () => {
      current = false;
    };
  }, [customerId, fail, token, type]);

  const receiving = type === 'payment';
  const allocations = (documents ?? [])
    .map((document) => ({ documentId: document.id, amount: toMillimes(amounts[document.id] ?? '') / 1000 }))
    .filter((row) => row.amount > 0);
  const gross =
    allocations.reduce((total, row) => total + Math.round(row.amount * 1000), 0) + (receiving ? toMillimes(advance) : 0);
  const kept = receiving ? toMillimes(withheld) : 0;
  const net = gross - kept;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await props.run(
      () =>
        createCustomerPayment(token, {
          id, customerId: Number(customerId), type, day, method, amount: net / 1000, withheld: kept / 1000,
          withholdingReference: kept ? withholdingReference : '',
          bankReference: isCash(method) ? '' : bankReference,
          bankName: hasDueDay(method) ? bankName : '',
          dueDay: hasDueDay(method) ? dueDay : '', note, allocations,
        }),
      receiving ? 'Règlement enregistré.' : 'Remboursement enregistré.',
    );
    if (saved) props.onClose();
  };
  return (
    <form className="panel" onSubmit={(event) => void submit(event)}>
      <div className="panel-toolbar">
        <h2>{receiving ? 'Encaisser un client' : 'Rembourser un client'}</h2>
        <button type="button" className="secondary-button" onClick={props.onClose}>Fermer</button>
      </div>
      <div className="form-grid stock-line">
        <label>
          Opération
          <select value={type} onChange={(event) => setType(event.target.value as typeof type)}>
            <option value="payment">Le client me paie</option>
            <option value="refund">Je lui rembourse un avoir</option>
          </select>
        </label>
        <label>
          Client
          <CustomerSelect customers={customers} value={customerId} onChange={setCustomerId} />
        </label>
        <label>
          Date
          <input type="date" required max={tunisDay()} value={day} onChange={(event) => setDay(event.target.value)} />
        </label>
        <label>
          Mode
          <MethodSelect value={method} onChange={setMethod} />
        </label>
        {isCash(method) ? null : (
          <label>
            {method === 'check' ? 'N° du chèque' : method === 'bill' ? 'N° de la traite' : 'Référence bancaire'}
            <input required={hasDueDay(method)} maxLength={60} value={bankReference} onChange={(event) => setBankReference(event.target.value)} />
          </label>
        )}
        {hasDueDay(method) ? (
          <>
            <label>Banque<input maxLength={80} value={bankName} onChange={(event) => setBankName(event.target.value)} /></label>
            <label>Échéance<input type="date" value={dueDay} onChange={(event) => setDueDay(event.target.value)} /></label>
          </>
        ) : null}
      </div>

      {documents && documents.length > 0 ? (
        <div className="table-scroll">
          <table className="purchase-lines">
            <thead>
              <tr><th>{receiving ? 'Pièce' : 'Avoir'}</th><th>Échéance</th><th className="number">Reste</th><th>Montant à solder</th><th aria-label="Tout" /></tr>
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
      ) : documents ? (
        <div className="notice">
          {receiving ? 'Ce client ne doit rien : le montant saisi sera un acompte.' : 'Aucun avoir à rembourser à ce client.'}
        </div>
      ) : null}

      <div className="purchase-footer">
        <div className="form-grid stock-line">
          {receiving ? (
            <>
              <label>
                Acompte sans facture (TND)
                <input type="number" min="0" step="0.001" value={advance} onChange={(event) => setAdvance(event.target.value)} />
              </label>
              <label>
                Retenue à la source gardée par le client
                <input type="number" min="0" step="0.001" value={withheld} onChange={(event) => setWithheld(event.target.value)} />
              </label>
              {kept > 0 ? (
                <label>
                  N° du certificat de retenue
                  <input required maxLength={60} value={withholdingReference} onChange={(event) => setWithholdingReference(event.target.value)} />
                </label>
              ) : null}
            </>
          ) : null}
          <label>Note<input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></label>
        </div>
        <dl className="purchase-totals" aria-live="polite">
          <dt>Montant soldé</dt><dd>{formatTnd(gross / 1000)}</dd>
          {kept ? <><dt>Retenue</dt><dd>− {formatTnd(kept / 1000)}</dd></> : null}
          <dt><strong>{receiving ? 'Net à recevoir' : 'À rendre'}</strong></dt><dd><strong>{formatTnd(net / 1000)}</strong></dd>
        </dl>
      </div>
      <div className="modal-actions">
        <button type="submit" className="primary-button" disabled={saving || gross <= 0 || net < 0}>
          {receiving ? 'Enregistrer le règlement' : 'Enregistrer le remboursement'}
        </button>
      </div>
    </form>
  );
}

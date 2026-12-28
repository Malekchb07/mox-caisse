import {
  amountInWords,
  EditableSalesDocumentType,
  isCustomerCredit,
  isCustomerDebit,
  SALES_DOCUMENT_LABELS,
  SALES_DOCUMENT_TYPES,
  SalesDocumentType,
  SalesDocumentView,
} from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { dayLabel, tunisDay } from '../../lib/days';
import type { DocumentSettlement } from '../../lib/purchases-api';
import { formatQuantity, formatTnd, newId } from '../../lib/quantity';
import {
  allocateSalesCredit,
  cancelCustomerSettlement,
  cancelSalesDocument,
  confirmSalesDraft,
  getCustomerSchedule,
  getSalesDocument,
  getSalesDocuments,
  getSalesSettlements,
  invoiceTicket,
} from '../../lib/selling-api';
import { StatusPill } from '../purchases/shared';
import { ReportPrintStyle } from '../ReportTable';
import { DocumentEditor, EditorTarget } from './DocumentEditor';
import { CustomerSelect, Shared, TicketToInvoice } from './shared';

const NEW_LABELS: Record<EditableSalesDocumentType, string> = {
  quote: 'Devis',
  order: 'Commande',
  delivery: 'Livraison',
  return: 'Retour',
  invoice: 'Facture',
  credit_note: 'Avoir',
};
/** Un retour part toujours d'un bon de livraison. */
const CREATABLE = SALES_DOCUMENT_TYPES.filter((type) => type !== 'return');
type View =
  | { mode: 'list' }
  | { mode: 'detail'; id: string }
  | { mode: 'edit'; target: EditorTarget }
  | { mode: 'ticket'; ticket: TicketToInvoice };

export function DocumentsTab(
  props: Shared & { ticket: TicketToInvoice | null; onPay: (customerId: number) => void },
) {
  const { token, customers, canEdit, fail } = props;
  const [view, setView] = useState<View>(
    props.ticket ? { mode: 'ticket', ticket: props.ticket } : { mode: 'list' },
  );
  const [type, setType] = useState<SalesDocumentType | ''>('');
  const [customerId, setCustomerId] = useState<number | ''>('');
  const [documents, setDocuments] = useState<SalesDocumentView[] | null>(null);

  useEffect(() => {
    if (view.mode !== 'list') return;
    let current = true;
    getSalesDocuments(token, { type, customerId: customerId || undefined }).then((rows) => {
      if (current) setDocuments(rows);
    }, fail);
    return () => {
      current = false;
    };
  }, [customerId, fail, token, type, view.mode]);

  const open = (id: string) => setView({ mode: 'detail', id });
  const back = () => setView({ mode: 'list' });
  if (view.mode === 'edit') {
    return <DocumentEditor {...props} target={view.target} onDone={(document) => open(document.id)} onCancel={back} />;
  }
  if (view.mode === 'ticket') {
    return <TicketForm {...props} ticket={view.ticket} onDone={(document) => open(document.id)} onCancel={back} />;
  }
  if (view.mode === 'detail') {
    return (
      <DocumentDetail
        {...props}
        key={view.id}
        id={view.id}
        onOpen={open}
        onEdit={(target) => setView({ mode: 'edit', target })}
        onBack={back}
      />
    );
  }
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <h2>Pièces de vente</h2>
        {canEdit ? (
          <div className="report-actions">
            {CREATABLE.map((value) => (
              <button
                key={value} type="button"
                className={value === 'invoice' ? 'primary-button' : 'secondary-button'}
                disabled={customers.length === 0}
                onClick={() => setView({ mode: 'edit', target: { type: value, customerId } })}
              >
                + {NEW_LABELS[value]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {customers.length === 0 ? (
        <div className="notice">Commencez par créer un client dans l’onglet « Clients ».</div>
      ) : null}
      <div className="form-grid stock-line">
        <label>
          Type
          <select value={type} onChange={(event) => setType(event.target.value as SalesDocumentType | '')}>
            <option value="">Toutes les pièces</option>
            {(Object.keys(SALES_DOCUMENT_LABELS) as SalesDocumentType[]).map((value) => (
              <option key={value} value={value}>{SALES_DOCUMENT_LABELS[value]}</option>
            ))}
          </select>
        </label>
        <label>
          Client
          <CustomerSelect customers={customers} value={customerId} onChange={setCustomerId} all="Tous les clients" />
        </label>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Pièce</th><th>Type</th><th>Date</th><th>Client</th>
              <th className="number">Total TTC</th><th className="number">Reste</th><th>État</th>
            </tr>
          </thead>
          <tbody>
            {documents?.map((document) => (
              <tr key={document.id}>
                <td>
                  <button type="button" className="text-button" onClick={() => open(document.id)}>{document.reference}</button>
                </td>
                <td>{SALES_DOCUMENT_LABELS[document.type]}</td>
                <td>{dayLabel(document.documentDay)}</td>
                <td>{document.customer.name}</td>
                <td className="number">{formatTnd(document.totalTtc)}</td>
                <td className="number">{document.open ? formatTnd(document.open) : '—'}</td>
                <td><StatusPill status={document.status} /> <small className="muted">{progress(document)}</small></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {documents?.length === 0 ? <p className="empty-state">Aucune pièce.</p> : null}
    </section>
  );
}

/** Ce qui reste à faire sur une pièce, en deux mots. */
function progress(document: SalesDocumentView): string {
  if (document.status !== 'validated') return '';
  switch (document.type) {
    case 'quote':
      if (document.derived.length > 0) return 'accepté';
      return document.dueDay && document.dueDay < tunisDay() ? 'expiré' : 'en attente';
    case 'order':
      return document.next.includes('invoice') ? 'à livrer' : '';
    case 'delivery':
      return document.next.includes('invoice') ? 'à facturer' : '';
    case 'return':
      return '';
    default:
      if (isCustomerDebit(document.type)) return document.open ? 'à encaisser' : 'réglée';
      return document.open ? 'à imputer' : 'utilisé';
  }
}

/** Facture d'un ticket : les lignes sont celles du journal de caisse, rien ne se saisit. */
function TicketForm(
  props: Shared & { ticket: TicketToInvoice; onDone: (document: SalesDocumentView) => void; onCancel: () => void },
) {
  const { ticket, customers, token, saving } = props;
  const [id] = useState(newId);
  const [customerId, setCustomerId] = useState<number | ''>(ticket.customerId ?? '');
  const [documentDay, setDocumentDay] = useState(tunisDay());
  const [stampDuty, setStampDuty] = useState('1');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await props.run(
      () =>
        invoiceTicket(token, {
          id, saleId: ticket.saleId, customerId: Number(customerId), documentDay, stampDuty: Number(stampDuty) || 0,
        }),
      'Facture émise.',
    );
    if (saved) props.onDone(saved);
  };
  return (
    <form className="panel" onSubmit={(event) => void submit(event)}>
      <div className="panel-toolbar">
        <div>
          <h2>Facturer le ticket n° {ticket.number}</h2>
          <p className="muted">
            {formatTnd(ticket.amount)} déjà enregistrés en caisse : la facture reprend les articles et la TVA du ticket,
            sans nouvelle sortie de stock. Une fois émise, elle ne se modifie plus.
          </p>
        </div>
        <button type="button" className="secondary-button" onClick={props.onCancel}>Fermer</button>
      </div>
      <div className="form-grid stock-line">
        <label>
          Client
          <CustomerSelect customers={customers} value={customerId} onChange={setCustomerId} disabled={ticket.customerId !== null} />
        </label>
        <label>
          Date de la facture
          <input type="date" required max={tunisDay()} value={documentDay} onChange={(event) => setDocumentDay(event.target.value)} />
        </label>
        <label>
          Timbre fiscal (TND)
          <input type="number" min="0" max="100" step="0.001" value={stampDuty} onChange={(event) => setStampDuty(event.target.value)} />
          <small>Seul montant qui reste à payer.</small>
        </label>
      </div>
      <div className="modal-actions">
        <button type="submit" className="primary-button" disabled={saving}>Émettre la facture</button>
      </div>
    </form>
  );
}

function DocumentDetail(
  props: Shared & {
    id: string;
    onOpen: (id: string) => void;
    onEdit: (target: EditorTarget) => void;
    onBack: () => void;
    onPay: (customerId: number) => void;
  },
) {
  const { id, token, canEdit, saving, run, fail } = props;
  const [document, setDocument] = useState<SalesDocumentView | null>(null);
  const [settlements, setSettlements] = useState<DocumentSettlement[]>([]);
  const [debts, setDebts] = useState<Array<{ id: string; label: string; open: number }>>([]);
  const [target, setTarget] = useState('');
  const [amount, setAmount] = useState('');

  const load = useCallback(async () => {
    try {
      const loaded = await getSalesDocument(token, id);
      setDocument(loaded);
      const credit = isCustomerCredit(loaded.type);
      if (credit || isCustomerDebit(loaded.type)) setSettlements(await getSalesSettlements(token, id));
      if (credit && loaded.open > 0) {
        const schedule = await getCustomerSchedule(token);
        setDebts(
          schedule.documents
            .filter((debt) => debt.customer.id === loaded.customer.id)
            .map((debt) => ({ id: debt.id, open: debt.open, label: `${debt.reference} · reste ${formatTnd(debt.open)}` })),
        );
      }
    } catch (error) {
      fail(error);
    }
  }, [fail, id, token]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!document) return <p className="muted">Chargement…</p>;
  const act = async (action: () => Promise<unknown>, success: string) => {
    await run(action, success);
    await load();
  };
  const { seller, customer, vatExemption } = document.parties;
  const debit = isCustomerDebit(document.type);
  const credit = isCustomerCredit(document.type);
  const closed = debit || credit;
  const billing = document.type === 'invoice' || document.type === 'credit_note';
  const dueLabel = { quote: 'Valable jusqu’au', order: 'Livraison souhaitée le' }[document.type as string] ?? 'Échéance le';
  const party = (title: string, side: typeof seller) => (
    <div>
      <small className="muted">{title}</small>
      <strong>{side.name}</strong>
      {side.address ? <span>{side.address}</span> : null}
      {side.taxId ? <span>Matricule fiscal : {side.taxId}</span> : null}
      {side.phone ? <span>Tél. {side.phone}</span> : null}
    </div>
  );
  return (
    <section className="panel">
      <ReportPrintStyle />
      <style>{'@media print { @page { size: A4 portrait; margin: 14mm; } }'}</style>
      <div className="panel-toolbar">
        <div>
          <h2>{SALES_DOCUMENT_LABELS[document.type]} {document.reference}</h2>
          <p className="muted">
            {document.branchName}, le {dayLabel(document.documentDay)}
            {document.dueDay ? ` · ${dueLabel} ${dayLabel(document.dueDay)}` : ''}
            {document.customerReference ? ` · votre référence : ${document.customerReference}` : ''}
          </p>
          {document.sources.length > 0 ? (
            <p className="muted">Suivant {document.sources.map((link) => `${SALES_DOCUMENT_LABELS[link.type].toLowerCase()} ${link.reference}`).join(', ')}</p>
          ) : null}
          {document.warehouse ? <p className="muted no-print">Dépôt {document.warehouse.name}</p> : null}
          {document.note ? <p className="muted">{document.note}</p> : null}
        </div>
        <div className="report-actions">
          <StatusPill status={document.status} />
          <button type="button" className="secondary-button" onClick={() => window.print()}>Imprimer</button>
          <button type="button" className="secondary-button" onClick={props.onBack}>Fermer</button>
        </div>
      </div>
      {document.status === 'cancelled' ? (
        <div className="notice">Annulé par {document.cancelledByName}. La pièce garde son numéro et ne compte plus.</div>
      ) : null}
      {document.status === 'draft' ? <div className="notice">Brouillon, sans valeur pour le client.</div> : null}
      <div className="sales-parties">
        {party('Vendeur', seller)}
        {party('Client', customer)}
      </div>
      {document.items.length > 0 ? (
        <div className="table-scroll">
          <table className="report-table">
            <thead>
              <tr>
                <th>Désignation</th><th className="number">Quantité</th><th className="number">Prix unitaire HT</th>
                <th className="number">Remise</th><th className="number">TVA</th><th className="number">Total HT</th>
              </tr>
            </thead>
            <tbody>
              {document.items.map((item) => (
                <tr key={item.id}>
                  <td>{item.productName}</td>
                  <td className="number">{formatQuantity(item.quantity, item.unit ?? 'piece')}</td>
                  <td className="number">{item.unitPrice.toFixed(3)}</td>
                  <td className="number">{item.discountRate ? `${item.discountRate} %` : '—'}</td>
                  <td className="number">{item.vatRate} %</td>
                  <td className="number">{item.lineTotal.toFixed(3)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="purchase-text">
          {document.type === 'account_sale'
            ? `Part du ticket ${document.ticketNumber} mise au compte du client.`
            : `Part du retour ${document.ticketNumber} reprise sur le compte du client.`}
        </p>
      )}
      <div className="purchase-footer">
        <div>
          {vatExemption ? <p className="purchase-text">{vatExemption}</p> : null}
          {billing ? (
            <p className="purchase-text">
              {document.type === 'invoice' ? 'Arrêtée la présente facture' : 'Arrêté le présent avoir'} à la somme de :{' '}
              <strong>{amountInWords(document.totalTtc)}</strong>.
            </p>
          ) : null}
          {document.paidOnTicket ? (
            <p className="purchase-text">
              {debit ? 'Réglé' : 'Remboursé'} en caisse : {formatTnd(document.paidOnTicket)}, ticket n° {document.ticketNumber}.
            </p>
          ) : null}
          <div className="no-print">
            {[
              ...document.sources.map((link) => ({ ...link, label: 'Tiré de' })),
              ...document.derived.map((link) => ({ ...link, label: 'A donné' })),
            ].map((link) => (
              <span key={link.id} className="purchase-link purchase-text">
                {link.label}{' '}
                <button type="button" className="text-button" onClick={() => props.onOpen(link.id)}>{link.reference}</button>
              </span>
            ))}
            {settlements.map((settlement) => (
              <p key={settlement.id} className="purchase-text">
                {debit ? 'Réglé par' : 'Utilisé pour'} {settlement.reference} : {formatTnd(settlement.amount)}{' '}
                {canEdit && settlement.canCancel ? (
                  <button
                    type="button" className="text-button" disabled={saving}
                    onClick={() => void act(() => cancelCustomerSettlement(token, settlement.id), 'Imputation défaite.')}
                  >
                    Défaire
                  </button>
                ) : null}
              </p>
            ))}
          </div>
        </div>
        <dl className="purchase-totals">
          <dt>Total HT</dt><dd>{formatTnd(document.totalHt)}</dd>
          {document.vat.map((row) => (
            <div key={row.rate}><dt>TVA {row.rate} % sur {row.base.toFixed(3)}</dt><dd>{formatTnd(row.vat)}</dd></div>
          ))}
          {document.stampDuty ? <><dt>Timbre fiscal</dt><dd>{formatTnd(document.stampDuty)}</dd></> : null}
          <dt><strong>Total TTC</strong></dt><dd><strong>{formatTnd(document.totalTtc)}</strong></dd>
          {closed && (document.settled || document.paidOnTicket) ? (
            <div className="no-print"><dt>Reste</dt><dd>{formatTnd(document.open)}</dd></div>
          ) : null}
        </dl>
      </div>

      {canEdit && credit && document.open > 0 ? (
        debts.length > 0 ? (
          <form
            className="no-print"
            onSubmit={(event) => {
              event.preventDefault();
              void act(
                () => allocateSalesCredit(token, id, { documentId: target, amount: Number(amount) }),
                'Avoir imputé.',
              );
            }}
          >
            <div className="form-grid stock-line">
              <label>
                Imputer sur
                <select
                  required value={target}
                  onChange={(event) => {
                    const debt = debts.find((row) => row.id === event.target.value);
                    setTarget(event.target.value);
                    setAmount(debt ? Math.min(debt.open, document.open).toFixed(3) : '');
                  }}
                >
                  <option value="">Sélectionner</option>
                  {debts.map((debt) => <option key={debt.id} value={debt.id}>{debt.label}</option>)}
                </select>
              </label>
              <label>
                Montant (TND)
                <input type="number" required min="0.001" step="0.001" max={document.open} value={amount} onChange={(event) => setAmount(event.target.value)} />
              </label>
            </div>
            <button type="submit" className="secondary-button" disabled={saving}>Imputer l’avoir</button>
          </form>
        ) : (
          <div className="notice no-print">Ce client ne doit rien d’autre : l’avoir reste disponible, ou se rembourse dans « Règlements ».</div>
        )
      ) : null}

      {canEdit && document.status !== 'cancelled' ? (
        <div className="modal-actions no-print">
          {!closed && document.derived.length === 0 ? (
            <button
              type="button" className="secondary-button" disabled={saving}
              onClick={() => {
                const stock = document.type === 'delivery' || document.type === 'return' ? ' Le stock reviendra à ce qu’il était.' : '';
                if (window.confirm(`Annuler ${document.reference} ?${stock}`)) {
                  void act(() => cancelSalesDocument(token, id), `${document.reference} annulé.`);
                }
              }}
            >
              Annuler la pièce
            </button>
          ) : null}
          {document.status === 'draft' ? (
            <>
              <button type="button" className="secondary-button" onClick={() => props.onEdit({ type: document.type as 'quote' | 'order', draft: document })}>Modifier</button>
              <button type="button" className="primary-button" disabled={saving} onClick={() => void act(() => confirmSalesDraft(token, id), 'Pièce validée.')}>
                Valider
              </button>
            </>
          ) : null}
          {document.next.map((type) => (
            <button
              key={type} type="button"
              className={type === 'return' || type === 'credit_note' ? 'secondary-button' : 'primary-button'}
              onClick={() => props.onEdit({ type, source: document })}
            >
              Créer : {NEW_LABELS[type].toLowerCase()}
            </button>
          ))}
          {debit && document.open > 0 ? (
            <button type="button" className="primary-button" onClick={() => props.onPay(document.customer.id)}>Encaisser</button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

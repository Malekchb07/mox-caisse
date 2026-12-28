import { PURCHASE_TYPE_LABELS, PurchaseType, PurchaseView } from '@caisse/types';
import { useCallback, useEffect, useState } from 'react';

import { useWorkspace } from '../../auth/AuthContext';
import { dayLabel } from '../../lib/days';
import {
  allocateCredit,
  cancelPurchase,
  cancelSettlement,
  confirmOrder,
  DocumentSettlement,
  getPurchase,
  getPurchases,
  getSchedule,
  getSettlements,
} from '../../lib/purchases-api';
import { formatQuantity, formatTnd } from '../../lib/quantity';
import { ReportPrintStyle } from '../ReportTable';
import { DocumentEditor, EditorTarget } from './DocumentEditor';
import { Shared, StatusPill, SupplierSelect } from './shared';

const TYPES = Object.keys(PURCHASE_TYPE_LABELS) as PurchaseType[];
const NEW_LABELS: Record<PurchaseType, string> = {
  order: 'Commande',
  receipt: 'Réception',
  invoice: 'Facture',
  return: 'Retour',
  credit_note: 'Avoir',
};
type View = { mode: 'list' } | { mode: 'detail'; id: string } | { mode: 'edit'; target: EditorTarget };

export function DocumentsTab(props: Shared & { onPay: (supplierId: string) => void }) {
  const { token, suppliers, canEdit, fail } = props;
  const [view, setView] = useState<View>({ mode: 'list' });
  const [type, setType] = useState<PurchaseType | ''>('');
  const [supplierId, setSupplierId] = useState('');
  const [documents, setDocuments] = useState<PurchaseView[] | null>(null);

  useEffect(() => {
    if (view.mode !== 'list') return;
    let current = true;
    getPurchases(token, { type, supplierId }).then((rows) => {
      if (current) setDocuments(rows);
    }, fail);
    return () => {
      current = false;
    };
  }, [fail, supplierId, token, type, view.mode]);

  const open = (id: string) => setView({ mode: 'detail', id });
  if (view.mode === 'edit') {
    return (
      <DocumentEditor
        {...props}
        target={view.target}
        onDone={(document) => open(document.id)}
        onCancel={() => setView({ mode: 'list' })}
      />
    );
  }
  if (view.mode === 'detail') {
    return (
      <DocumentDetail
        {...props}
        key={view.id}
        id={view.id}
        onOpen={open}
        onEdit={(target) => setView({ mode: 'edit', target })}
        onBack={() => setView({ mode: 'list' })}
      />
    );
  }
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <h2>Pièces d’achat</h2>
        {canEdit ? (
          <div className="report-actions">
            {TYPES.map((value) => (
              <button
                key={value} type="button"
                className={value === 'order' ? 'primary-button' : 'secondary-button'}
                disabled={suppliers.length === 0}
                onClick={() => setView({ mode: 'edit', target: { type: value, supplierId } })}
              >
                + {NEW_LABELS[value]}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {suppliers.length === 0 ? (
        <div className="notice">Commencez par créer un fournisseur dans l’onglet « Fournisseurs ».</div>
      ) : null}
      <div className="form-grid stock-line">
        <label>
          Type
          <select value={type} onChange={(event) => setType(event.target.value as PurchaseType | '')}>
            <option value="">Toutes les pièces</option>
            {TYPES.map((value) => <option key={value} value={value}>{PURCHASE_TYPE_LABELS[value]}</option>)}
          </select>
        </label>
        <label>
          Fournisseur
          <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} all="Tous les fournisseurs" />
        </label>
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Pièce</th><th>Date</th><th>Fournisseur</th><th>Son numéro</th>
              <th className="number">Total TTC</th><th className="number">Reste</th><th>État</th>
            </tr>
          </thead>
          <tbody>
            {documents?.map((document) => (
              <tr key={document.id}>
                <td>
                  <button type="button" className="text-button" onClick={() => open(document.id)}>{document.reference}</button>
                </td>
                <td>{dayLabel(document.documentDay)}</td>
                <td>{document.supplier.name}</td>
                <td>{document.supplierReference ?? '—'}</td>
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
function progress(document: PurchaseView): string {
  if (document.status !== 'validated') return '';
  if (document.type === 'order') return document.next.includes('receipt') ? 'à recevoir' : '';
  if (document.type === 'receipt') return document.next.includes('invoice') ? 'à facturer' : '';
  if (document.type === 'return') return document.next.includes('credit_note') ? 'avoir attendu' : '';
  if (document.open === 0) return document.type === 'invoice' ? 'réglée' : 'utilisé';
  return document.type === 'invoice' ? 'à payer' : 'à imputer';
}

function DocumentDetail(
  props: Shared & {
    id: string;
    onOpen: (id: string) => void;
    onEdit: (target: EditorTarget) => void;
    onBack: () => void;
    onPay: (supplierId: string) => void;
  },
) {
  const { id, token, canEdit, saving, run, fail } = props;
  const { company } = useWorkspace();
  const [document, setDocument] = useState<PurchaseView | null>(null);
  const [settlements, setSettlements] = useState<DocumentSettlement[]>([]);
  const [invoices, setInvoices] = useState<Array<{ id: string; label: string; open: number }>>([]);
  const [target, setTarget] = useState('');
  const [amount, setAmount] = useState('');

  const load = useCallback(async () => {
    try {
      const loaded = await getPurchase(token, id);
      setDocument(loaded);
      if (loaded.type === 'invoice') setSettlements(await getSettlements(token, id));
      if (loaded.type === 'credit_note' && loaded.open > 0) {
        const schedule = await getSchedule(token);
        setInvoices(
          schedule.invoices
            .filter((invoice) => invoice.supplier.id === loaded.supplier.id)
            .map((invoice) => ({
              id: invoice.id,
              label: `${invoice.supplierReference ?? invoice.reference} · reste ${formatTnd(invoice.open)}`,
              open: invoice.open,
            })),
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
  const links = [
    ...document.sources.map((link) => ({ ...link, label: 'Tiré de' })),
    ...document.derived.map((link) => ({ ...link, label: 'A donné' })),
  ];
  return (
    <section className="panel">
      <ReportPrintStyle />
      <style>{'@media print { @page { size: A4 portrait; margin: 14mm; } }'}</style>
      <div className="panel-toolbar">
        <div>
          <p className="muted">{company.name} · {document.branchName}</p>
          <h2>{PURCHASE_TYPE_LABELS[document.type]} {document.reference}</h2>
          <p className="muted">
            {document.supplier.name} · {dayLabel(document.documentDay)}
            {document.supplierReference ? ` · n° ${document.supplierReference}` : ''}
            {document.dueDay ? ` · ${document.type === 'order' ? 'livraison souhaitée' : 'échéance'} ${dayLabel(document.dueDay)}` : ''}
            {document.warehouse ? ` · dépôt ${document.warehouse.name}` : ''}
          </p>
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
      <div className="table-scroll">
        <table className="report-table">
          <thead>
            <tr>
              <th>Désignation</th><th className="number">Quantité</th><th className="number">Prix HT</th>
              <th className="number">Remise</th><th className="number">TVA</th><th className="number">Total HT</th>
            </tr>
          </thead>
          <tbody>
            {document.items.map((item) => (
              <tr key={item.id}>
                <td>{item.productName}{item.fodec ? ' (FODEC)' : ''}</td>
                <td className="number">{formatQuantity(item.quantity, item.unit ?? 'piece')}</td>
                <td className="number">{item.unitCost.toFixed(3)}</td>
                <td className="number">{item.discountRate ? `${item.discountRate} %` : '—'}</td>
                <td className="number">{item.vatRate === null ? '—' : `${item.vatRate} %`}</td>
                <td className="number">{item.lineTotal.toFixed(3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="purchase-footer">
        <div className="no-print">
          {links.length > 0 ? (
            <p className="purchase-text">
              {links.map((link) => (
                <span key={link.id} className="purchase-link">
                  {link.label}{' '}
                  <button type="button" className="text-button" onClick={() => props.onOpen(link.id)}>{link.reference}</button>
                </span>
              ))}
            </p>
          ) : null}
          {settlements.map((settlement) => (
            <p key={settlement.id} className="purchase-text">
              Réglé par {settlement.reference} : {formatTnd(settlement.amount)}{' '}
              {canEdit && settlement.canCancel ? (
                <button
                  type="button" className="text-button" disabled={saving}
                  onClick={() => void act(() => cancelSettlement(token, settlement.id), 'Imputation défaite.')}
                >
                  Défaire
                </button>
              ) : null}
            </p>
          ))}
        </div>
        <dl className="purchase-totals">
          <dt>Total HT</dt><dd>{formatTnd(document.totalHt)}</dd>
          {document.totalFodec ? <><dt>FODEC</dt><dd>{formatTnd(document.totalFodec)}</dd></> : null}
          <dt>TVA</dt><dd>{formatTnd(document.totalVat)}</dd>
          {document.stampDuty ? <><dt>Timbre</dt><dd>{formatTnd(document.stampDuty)}</dd></> : null}
          {document.rounding ? <><dt>Arrondi</dt><dd>{formatTnd(document.rounding)}</dd></> : null}
          <dt><strong>Total TTC</strong></dt><dd><strong>{formatTnd(document.totalTtc)}</strong></dd>
          {document.settled ? (
            <>
              <dt>{document.type === 'invoice' ? 'Réglé' : 'Utilisé'}</dt><dd>{formatTnd(document.settled)}</dd>
              <dt>Reste</dt><dd>{formatTnd(document.open)}</dd>
            </>
          ) : null}
        </dl>
      </div>

      {canEdit && document.type === 'credit_note' && document.open > 0 ? (
        invoices.length > 0 ? (
          <form
            className="no-print"
            onSubmit={(event) => {
              event.preventDefault();
              void act(
                () => allocateCredit(token, id, { documentId: target, amount: Number(amount) }),
                'Avoir imputé sur la facture.',
              );
            }}
          >
            <div className="form-grid stock-line">
              <label>
                Imputer sur la facture
                <select
                  required value={target}
                  onChange={(event) => {
                    const invoice = invoices.find((row) => row.id === event.target.value);
                    setTarget(event.target.value);
                    setAmount(invoice ? Math.min(invoice.open, document.open).toFixed(3) : '');
                  }}
                >
                  <option value="">Sélectionner</option>
                  {invoices.map((invoice) => <option key={invoice.id} value={invoice.id}>{invoice.label}</option>)}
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
          <div className="notice">Aucune facture à payer chez ce fournisseur : l’avoir reste disponible.</div>
        )
      ) : null}

      {canEdit && document.status !== 'cancelled' ? (
        <div className="modal-actions no-print">
          {document.derived.length === 0 && document.settled === 0 ? (
            <button
              type="button" className="secondary-button" disabled={saving}
              onClick={() => {
                const stock = ['receipt', 'return', 'invoice'].includes(document.type) ? ' Le stock reviendra à ce qu’il était.' : '';
                if (window.confirm(`Annuler ${document.reference} ?${stock}`)) {
                  void act(() => cancelPurchase(token, id), `${document.reference} annulé.`);
                }
              }}
            >
              Annuler la pièce
            </button>
          ) : null}
          {document.status === 'draft' ? (
            <>
              <button type="button" className="secondary-button" onClick={() => props.onEdit({ type: 'order', order: document })}>Modifier</button>
              <button type="button" className="primary-button" disabled={saving} onClick={() => void act(() => confirmOrder(token, id), 'Commande validée.')}>
                Valider la commande
              </button>
            </>
          ) : null}
          {document.next.map((type) => (
            <button key={type} type="button" className={type === 'return' ? 'secondary-button' : 'primary-button'} onClick={() => props.onEdit({ type, source: document })}>
              Créer : {NEW_LABELS[type].toLowerCase()}
            </button>
          ))}
          {document.type === 'invoice' && document.open > 0 ? (
            <button type="button" className="primary-button" onClick={() => props.onPay(document.supplier.id)}>Régler</button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

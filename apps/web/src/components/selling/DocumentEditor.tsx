import {
  AgreedPrice,
  EditableSalesDocumentType,
  purchaseAmounts,
  SALES_DOCUMENT_LABELS,
  SalesDocumentItemView,
  SalesDocumentView,
} from '@caisse/types';
import { FormEvent, useEffect, useState } from 'react';

import { dayLabel, tunisDay } from '../../lib/days';
import { formatQuantity, formatTnd, newId, quantityStep } from '../../lib/quantity';
import {
  createSalesDocument,
  getCustomerCatalog,
  getSalesDocuments,
  SalesContentInput,
  updateSalesDraft,
} from '../../lib/selling-api';
import { VAT_RATES } from '../purchases/shared';
import { CustomerSelect, Shared } from './shared';

type Line = {
  key: string;
  source?: { itemId: string; reference: string; left: number; fromDelivery: boolean; strict: boolean };
  /** « libre » : ligne sans article. */
  productId: string;
  label: string;
  quantity: string;
  unitPrice: string;
  discountRate: string;
  vatRate: number;
  /** Prix posé par le tarif du client, tant que personne ne l'a changé. */
  auto?: boolean;
};
const FREE = 'libre';
const DUE_LABELS: Partial<Record<EditableSalesDocumentType, string>> = {
  quote: 'Valable jusqu’au',
  order: 'Livraison souhaitée',
  invoice: 'Échéance',
};
const emptyLine = (free = false): Line => ({
  key: newId(), productId: free ? FREE : '', label: '', quantity: '1', unitPrice: '', discountRate: '0', vatRate: 19,
});

export type EditorTarget =
  | { type: EditableSalesDocumentType; customerId?: number | ''; source?: SalesDocumentView }
  | { type: 'quote' | 'order'; draft: SalesDocumentView };

export function DocumentEditor(
  props: Shared & { target: EditorTarget; onDone: (document: SalesDocumentView) => void; onCancel: () => void },
) {
  const { target, token, products, customers, saving, onDone, fail } = props;
  const { type } = target;
  const draft = 'draft' in target ? target.draft : undefined;
  const source = 'source' in target ? target.source : undefined;
  const billing = type === 'invoice' || type === 'credit_note';
  const canDraft = type === 'quote' || type === 'order';

  const copy = (item: SalesDocumentItemView, from?: SalesDocumentView): Line => ({
    key: newId(),
    source: from
      ? {
          itemId: item.id,
          reference: from.reference,
          left: item.remaining[type]!,
          fromDelivery: from.type === 'delivery',
          strict: from.type === 'delivery' || from.type === 'invoice',
        }
      : undefined,
    productId: item.productId === null ? FREE : String(item.productId),
    label: item.productName,
    quantity: String(from ? item.remaining[type] : item.quantity),
    unitPrice: String(item.unitPrice),
    discountRate: String(item.discountRate),
    vatRate: item.vatRate,
  });
  const linesFrom = (document: SalesDocumentView) =>
    document.items.filter((item) => (item.remaining[type] ?? 0) > 0).map((item) => copy(item, document));

  // Le même identifiant sert à tous les essais : un double envoi ne crée qu'une pièce.
  const [id] = useState(newId);
  const [customerId, setCustomerId] = useState<number | ''>(
    draft?.customer.id ?? source?.customer.id ?? ('customerId' in target ? (target.customerId ?? '') : ''),
  );
  const [documentDay, setDocumentDay] = useState(draft?.documentDay ?? tunisDay());
  const [dueDay, setDueDay] = useState(draft?.dueDay ?? '');
  const [customerReference, setCustomerReference] = useState(draft?.customerReference ?? source?.customerReference ?? '');
  const [note, setNote] = useState(draft?.note ?? '');
  const [warehouseId, setWarehouseId] = useState(draft?.warehouse?.id ?? source?.warehouse?.id ?? '');
  const [stampDuty, setStampDuty] = useState(type === 'invoice' ? '1' : '0');
  const [restock, setRestock] = useState(true);
  const [acceptOverLimit, setAcceptOverLimit] = useState(false);
  const [lines, setLines] = useState<Line[]>(() =>
    draft ? draft.items.map((item) => copy(item)) : source ? linesFrom(source) : [emptyLine(type === 'credit_note')],
  );
  const [pending, setPending] = useState<SalesDocumentView[]>([]);
  const [catalog, setCatalog] = useState<Map<number, AgreedPrice>>(new Map());

  const customer = customers.find((candidate) => candidate.id === customerId);
  const exempt =
    Boolean(customer?.vatExemptionRef) &&
    (!customer!.vatExemptionUntil || customer!.vatExemptionUntil >= documentDay);

  useEffect(() => {
    if (type !== 'invoice' || !customerId) return setPending([]);
    let current = true;
    getSalesDocuments(token, { type: 'delivery', customerId }).then((deliveries) => {
      if (current) setPending(deliveries.filter((delivery) => delivery.next.includes('invoice')));
    }, fail);
    return () => {
      current = false;
    };
  }, [customerId, fail, token, type]);

  /** Prix, remise et TVA d'un article pour ce client. */
  const priced = (productId: string, prices: Map<number, AgreedPrice>): Partial<Line> => {
    const product = products.find((candidate) => String(candidate.id) === productId);
    if (!product) return {};
    const price = prices.get(product.id);
    return {
      auto: true,
      vatRate: exempt ? 0 : product.taxRate,
      unitPrice: price ? String(price.unitPrice) : '',
      discountRate: String(price?.discountRate ?? 0),
    };
  };
  useEffect(() => {
    if (!customerId || !documentDay) return;
    let current = true;
    getCustomerCatalog(token, customerId, documentDay).then((rows) => {
      if (!current) return;
      const prices = new Map(rows.map((row) => [row.productId, row]));
      setCatalog(prices);
      setLines((all) => all.map((line) => (line.auto ? { ...line, ...priced(line.productId, prices) } : line)));
    }, fail);
    return () => {
      current = false;
    };
    // Le tarif dépend du client et de la date ; `priced` suit ces deux valeurs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customerId, documentDay, exempt, fail, products, token]);

  const patch = (key: string, change: Partial<Line>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const used = new Set(lines.map((line) => line.source?.reference));
  const waiting = pending.filter((delivery) => !used.has(delivery.reference));
  const addDelivery = (delivery: SalesDocumentView) =>
    setLines((current) => [
      ...current.filter((line) => line.source || line.productId || line.unitPrice),
      ...linesFrom(delivery),
    ]);

  const totals = purchaseAmounts(
    lines.map((line) => ({
      quantity: Number(line.quantity) || 0,
      unitCost: Number(line.unitPrice) || 0,
      discountRate: Number(line.discountRate) || 0,
      vatRate: line.vatRate,
    })),
    { stampMillimes: billing ? Math.round((Number(stampDuty) || 0) * 1000) : 0 },
  );
  const goodsBack = type === 'credit_note' && lines.some((line) => line.source && line.productId !== FREE);
  const leavesStock =
    type === 'invoice' && lines.some((line) => line.productId && line.productId !== FREE && !line.source?.fromDelivery);
  const moves = type === 'delivery' || type === 'return' || leavesStock || (goodsBack && restock);
  const managed = props.warehouses.filter((warehouse) => warehouse.isActive && warehouse.canManage);
  const limited = (type === 'delivery' || type === 'invoice') && customer != null && customer.creditLimit !== null;

  const save = async (asDraft: boolean) => {
    const content: SalesContentInput = {
      ...(moves ? { warehouseId: warehouseId || undefined } : {}),
      documentDay,
      dueDay: DUE_LABELS[type] ? dueDay : '',
      customerReference,
      note,
      stampDuty: billing ? Number(stampDuty) || 0 : 0,
      lines: lines.map((line) => ({
        ...(line.source
          ? { sourceItemId: line.source.itemId }
          : line.productId === FREE
            ? { label: line.label }
            : { productId: Number(line.productId) }),
        quantity: Number(line.quantity),
        unitPrice: Number(line.unitPrice),
        discountRate: Number(line.discountRate) || 0,
        vatRate: line.vatRate,
      })),
    };
    const saved = await props.run(
      () =>
        draft
          ? updateSalesDraft(token, draft.id, content)
          : createSalesDocument(token, {
              ...content,
              id,
              type,
              customerId: Number(customerId),
              ...(asDraft ? { draft: true } : {}),
              ...(goodsBack && restock ? { restock: true } : {}),
              ...(limited && acceptOverLimit ? { acceptOverLimit: true } : {}),
            }),
      'Pièce enregistrée.',
    );
    if (saved) onDone(saved);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const asDraft = submitter?.value === 'draft';
    const lasting = type === 'invoice' || type === 'credit_note';
    const question = `${SALES_DOCUMENT_LABELS[type]} de ${formatTnd(totals.totalMillimes / 1000)} pour ${customer?.name} : une fois émise, la pièce ne se modifie plus et ne s’annule pas. Continuer ?`;
    if (lasting && !window.confirm(question)) return;
    void save(asDraft);
  };

  return (
    <form className="panel" onSubmit={submit}>
      <div className="panel-toolbar">
        <div>
          <h2>{draft ? `Modifier ${draft.reference}` : SALES_DOCUMENT_LABELS[type]}</h2>
          {source ? <p className="muted">Tiré de {source.reference} · {source.customer.name}</p> : null}
        </div>
        <button type="button" className="secondary-button" onClick={props.onCancel}>Fermer</button>
      </div>
      <div className="form-grid stock-line">
        <label>
          Client
          <CustomerSelect customers={customers} value={customerId} onChange={setCustomerId} disabled={Boolean(draft ?? source)} />
        </label>
        <label>
          Date
          <input type="date" required max={tunisDay()} value={documentDay} onChange={(event) => setDocumentDay(event.target.value)} />
        </label>
        {DUE_LABELS[type] ? (
          <label>
            {DUE_LABELS[type]}
            <input type="date" min={documentDay} value={dueDay} onChange={(event) => setDueDay(event.target.value)} />
            {type === 'invoice' ? <small>Vide : délai du client.</small> : null}
          </label>
        ) : null}
        <label>
          Référence du client
          <input maxLength={60} placeholder="Son bon de commande" value={customerReference} onChange={(event) => setCustomerReference(event.target.value)} />
        </label>
        {moves && managed.length > 1 ? (
          <label>
            Dépôt
            <select value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)}>
              <option value="">Dépôt de vente</option>
              {managed.filter((warehouse) => !warehouse.isMain || warehouse.id === warehouseId).map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>{warehouse.branchName} · {warehouse.name}</option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {exempt ? (
        <div className="notice">Ce client achète en suspension de TVA (attestation n° {customer!.vatExemptionRef}) : les articles choisis sont mis à 0 %.</div>
      ) : null}
      {waiting.length > 0 ? (
        <div className="notice purchase-pending">
          <span>Livraisons à facturer :</span>
          {waiting.map((delivery) => (
            <button key={delivery.id} type="button" className="text-button" onClick={() => addDelivery(delivery)}>
              + {delivery.reference} du {dayLabel(delivery.documentDay)}
            </button>
          ))}
        </div>
      ) : null}
      {type === 'credit_note' && !source ? (
        <div className="notice">Pour créditer un article facturé, ouvrez la facture puis « Créer : avoir ». Ici, l’avoir porte sur un montant libre.</div>
      ) : null}

      <div className="table-scroll">
        <table className="purchase-lines">
          <thead>
            <tr>
              <th>Article</th><th>Quantité</th><th>Prix unitaire HT</th><th>Remise %</th><th>TVA</th>
              <th className="number">Total HT</th><th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {lines.map((line, index) => {
              const product = products.find((candidate) => String(candidate.id) === line.productId);
              return (
                <tr key={line.key}>
                  <td>
                    {line.source ? (
                      <>
                        {line.label}
                        <small className="muted"> {line.source.reference}, reste {formatQuantity(line.source.left, product?.unit)}</small>
                      </>
                    ) : (
                      <>
                        <select
                          aria-label="Article" required value={line.productId}
                          onChange={(event) => patch(line.key, { productId: event.target.value, auto: false, ...priced(event.target.value, catalog) })}
                        >
                          <option value="">Sélectionner</option>
                          {type === 'delivery' ? null : <option value={FREE}>Autre (service, transport…)</option>}
                          {type === 'credit_note' ? null : products.map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
                          ))}
                        </select>
                        {line.productId === FREE ? (
                          <input aria-label="Désignation" placeholder="Désignation" required maxLength={200} value={line.label} onChange={(event) => patch(line.key, { label: event.target.value })} />
                        ) : null}
                        {line.auto && catalog.get(Number(line.productId))?.agreed ? <small className="muted"> Prix convenu</small> : null}
                      </>
                    )}
                  </td>
                  <td>
                    <input
                      aria-label="Quantité" type="number" required
                      min={quantityStep(product?.unit)} step={quantityStep(product?.unit ?? 'kg')}
                      max={line.source?.strict ? line.source.left : undefined}
                      value={line.quantity} onChange={(event) => patch(line.key, { quantity: event.target.value })}
                    />
                  </td>
                  <td>
                    <input aria-label="Prix unitaire HT" type="number" required min="0" step="0.001" value={line.unitPrice} onChange={(event) => patch(line.key, { unitPrice: event.target.value, auto: false })} />
                  </td>
                  <td>
                    <input aria-label="Remise" type="number" min="0" max="100" step="0.01" value={line.discountRate} onChange={(event) => patch(line.key, { discountRate: event.target.value, auto: false })} />
                  </td>
                  <td>
                    <select aria-label="TVA" value={line.vatRate} disabled={type === 'credit_note' && Boolean(line.source)} onChange={(event) => patch(line.key, { vatRate: Number(event.target.value), auto: false })}>
                      {VAT_RATES.map((rate) => <option key={rate} value={rate}>{rate} %</option>)}
                    </select>
                  </td>
                  <td className="number">{formatTnd(totals.lines[index]!.htMillimes / 1000)}</td>
                  <td>
                    {lines.length > 1 ? (
                      <button type="button" className="text-button" onClick={() => setLines((current) => current.filter((other) => other.key !== line.key))}>
                        Retirer
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {type === 'return' ? null : (
        <button type="button" className="text-button" onClick={() => setLines((current) => [...current, emptyLine(type === 'credit_note')])}>
          + Ajouter une ligne
        </button>
      )}

      <div className="purchase-footer">
        <div>
          <div className="form-grid stock-line">
            {billing ? (
              <label>
                Timbre fiscal (TND)
                <input type="number" min="0" max="100" step="0.001" value={stampDuty} onChange={(event) => setStampDuty(event.target.value)} />
              </label>
            ) : null}
            <label>
              Note
              <input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
            </label>
          </div>
          {goodsBack ? (
            <label className="purchase-check">
              <input type="checkbox" checked={restock} onChange={(event) => setRestock(event.target.checked)} /> La marchandise revient en stock
            </label>
          ) : null}
          {limited ? (
            <label className="purchase-check">
              <input type="checkbox" checked={acceptOverLimit} onChange={(event) => setAcceptOverLimit(event.target.checked)} />{' '}
              Accepter de dépasser le plafond de {formatTnd(customer!.creditLimit!)} (solde actuel : {formatTnd(customer!.balance)})
            </label>
          ) : null}
        </div>
        <dl className="purchase-totals">
          <dt>Total HT</dt><dd>{formatTnd(totals.htMillimes / 1000)}</dd>
          {totals.vat.filter((row) => row.rate > 0).map((row) => (
            <div key={row.rate}><dt>TVA {row.rate} %</dt><dd>{formatTnd(row.vatMillimes / 1000)}</dd></div>
          ))}
          {billing && Number(stampDuty) ? <><dt>Timbre</dt><dd>{formatTnd(Number(stampDuty))}</dd></> : null}
          <dt><strong>Total TTC</strong></dt><dd><strong>{formatTnd(totals.totalMillimes / 1000)}</strong></dd>
        </dl>
      </div>
      {leavesStock ? (
        <div className="notice">Les articles sans bon de livraison sortent du stock avec cette facture.</div>
      ) : null}
      <div className="modal-actions">
        {canDraft && !draft ? (
          <button type="submit" value="draft" className="secondary-button" disabled={saving}>Garder en brouillon</button>
        ) : null}
        <button type="submit" className="primary-button" disabled={saving || lines.length === 0}>
          {draft ? 'Enregistrer' : billing ? 'Émettre' : 'Valider'}
        </button>
      </div>
    </form>
  );
}

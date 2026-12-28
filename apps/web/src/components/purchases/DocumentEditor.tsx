import {
  MAX_ROUNDING_MILLIMES,
  PURCHASE_TYPE_LABELS,
  purchaseAmounts,
  PurchaseItemView,
  PurchaseType,
  PurchaseView,
} from '@caisse/types';
import { FormEvent, useEffect, useState } from 'react';

import { dayLabel, tunisDay } from '../../lib/days';
import { createPurchase, getPurchases, PurchaseContentInput, updateOrder } from '../../lib/purchases-api';
import { formatQuantity, formatTnd, newId, quantityStep } from '../../lib/quantity';
import { Shared, SupplierSelect, VAT_RATES } from './shared';

type Line = {
  key: string;
  source?: { itemId: string; reference: string; left: number };
  /** « libre » : ligne sans article. */
  productId: string;
  label: string;
  quantity: string;
  unitCost: string;
  discountRate: string;
  fodec: boolean;
  vatRate: number;
};
const FREE = 'libre';
const REFERENCE_LABELS: Record<PurchaseType, string> = {
  order: 'Référence du devis',
  receipt: 'N° du bon de livraison',
  invoice: 'N° de la facture',
  return: 'Référence',
  credit_note: 'N° de l’avoir',
};

const emptyLine = (): Line => ({
  key: newId(), productId: '', label: '', quantity: '1', unitCost: '', discountRate: '0', fodec: false, vatRate: 19,
});

export type EditorTarget =
  | { type: PurchaseType; supplierId?: string; source?: PurchaseView }
  | { type: 'order'; order: PurchaseView };

export function DocumentEditor(
  props: Shared & { target: EditorTarget; onDone: (document: PurchaseView) => void; onCancel: () => void },
) {
  const { target, token, products, suppliers, saving, onDone } = props;
  const { type } = target;
  const order = 'order' in target ? target.order : undefined;
  const source = 'source' in target ? target.source : undefined;
  const billing = type === 'invoice' || type === 'credit_note';
  const goods = type === 'receipt' || type === 'return';

  /** Taux de TVA d'un ancien achat saisi sans TVA : celui de l'article. */
  const vatOf = (item: PurchaseItemView) =>
    item.vatRate ?? products.find((product) => product.id === item.productId)?.taxRate ?? 19;
  const copy = (item: PurchaseItemView, from?: { reference: string; left: number }): Line => ({
    key: newId(),
    source: from ? { itemId: item.id, ...from } : undefined,
    productId: item.productId === null ? FREE : String(item.productId),
    label: item.productName,
    quantity: String(from?.left ?? item.quantity),
    unitCost: String(item.unitCost),
    discountRate: String(item.discountRate),
    fodec: item.fodec,
    vatRate: vatOf(item),
  });
  const linesFrom = (document: PurchaseView) =>
    document.items
      .filter((item) => (item.remaining[type] ?? 0) > 0)
      .map((item) => copy(item, { reference: document.reference, left: item.remaining[type]! }));

  // Le même identifiant sert à tous les essais : un double envoi ne crée qu'une pièce.
  const [id] = useState(newId);
  const [supplierId, setSupplierId] = useState(
    order?.supplier.id ?? source?.supplier.id ?? ('supplierId' in target ? (target.supplierId ?? '') : ''),
  );
  const [documentDay, setDocumentDay] = useState(order?.documentDay ?? tunisDay());
  const [dueDay, setDueDay] = useState(order?.dueDay ?? '');
  const [supplierReference, setSupplierReference] = useState(order?.supplierReference ?? '');
  const [note, setNote] = useState(order?.note ?? '');
  const [warehouseId, setWarehouseId] = useState(order?.warehouse?.id ?? source?.warehouse?.id ?? '');
  const [stampDuty, setStampDuty] = useState(type === 'invoice' ? '1' : '0');
  const [paperTotal, setPaperTotal] = useState('');
  const [lines, setLines] = useState<Line[]>(() =>
    order ? order.items.map((item) => copy(item)) : source ? linesFrom(source) : [emptyLine()],
  );
  const [pending, setPending] = useState<PurchaseView[]>([]);
  const { fail } = props;

  useEffect(() => {
    if (type !== 'invoice' || !supplierId) return setPending([]);
    let current = true;
    getPurchases(token, { type: 'receipt', supplierId }).then((receipts) => {
      if (current) setPending(receipts.filter((receipt) => receipt.next.includes('invoice')));
    }, fail);
    return () => {
      current = false;
    };
  }, [fail, supplierId, token, type]);

  const patch = (key: string, change: Partial<Line>) =>
    setLines((current) => current.map((line) => (line.key === key ? { ...line, ...change } : line)));
  const chooseProduct = (key: string, productId: string) => {
    const product = products.find((candidate) => String(candidate.id) === productId);
    patch(key, {
      productId,
      ...(product ? { vatRate: product.taxRate, unitCost: product.purchasePrice ? String(product.purchasePrice) : '' } : {}),
    });
  };
  const used = new Set(lines.map((line) => line.source?.reference));
  const addReceipt = (receipt: PurchaseView) =>
    setLines((current) => [
      ...current.filter((line) => line.source || line.productId || line.unitCost),
      ...linesFrom(receipt),
    ]);

  const totals = purchaseAmounts(
    lines.map((line) => ({
      quantity: Number(line.quantity) || 0,
      unitCost: Number(line.unitCost) || 0,
      discountRate: Number(line.discountRate) || 0,
      fodec: line.fodec,
      vatRate: line.vatRate,
    })),
    { stampMillimes: billing ? Math.round((Number(stampDuty) || 0) * 1000) : 0 },
  );
  const gap = billing && paperTotal ? Math.round(Number(paperTotal) * 1000) - totals.totalMillimes : 0;
  const gapTooLarge = Math.abs(gap) > MAX_ROUNDING_MILLIMES;
  const entersStock =
    type === 'invoice' && lines.some((line) => line.productId !== FREE && line.productId && !line.source?.reference.startsWith('BR'));
  const managed = props.warehouses.filter((warehouse) => warehouse.isActive && warehouse.canManage);

  const save = async (draft: boolean) => {
    const content: PurchaseContentInput = {
      ...(goods || entersStock ? { warehouseId: warehouseId || undefined } : {}),
      documentDay,
      dueDay,
      supplierReference,
      note,
      stampDuty: billing ? Number(stampDuty) || 0 : 0,
      rounding: gap / 1000,
      lines: lines.map((line) => ({
        ...(line.source
          ? { sourceItemId: line.source.itemId }
          : line.productId === FREE
            ? { label: line.label }
            : { productId: Number(line.productId) }),
        quantity: Number(line.quantity),
        unitCost: Number(line.unitCost),
        discountRate: Number(line.discountRate) || 0,
        fodec: line.fodec,
        vatRate: line.vatRate,
      })),
    };
    const saved = await props.run(
      () =>
        order
          ? updateOrder(token, order.id, content)
          : createPurchase(token, { ...content, id, type, supplierId, ...(draft ? { draft } : {}) }),
      `${PURCHASE_TYPE_LABELS[type]} enregistré.`.replace('Facture fournisseur enregistré', 'Facture fournisseur enregistrée'),
    );
    if (saved) onDone(saved);
  };
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    void save(submitter?.value === 'draft');
  };

  return (
    <form className="panel" onSubmit={submit}>
      <div className="panel-toolbar">
        <div>
          <h2>{order ? `Modifier ${order.reference}` : PURCHASE_TYPE_LABELS[type]}</h2>
          {source ? <p className="muted">Tiré de {source.reference} · {source.supplier.name}</p> : null}
        </div>
        <button type="button" className="secondary-button" onClick={props.onCancel}>Fermer</button>
      </div>
      <div className="form-grid stock-line">
        <label>
          Fournisseur
          <SupplierSelect suppliers={suppliers} value={supplierId} onChange={setSupplierId} disabled={Boolean(order ?? source)} />
        </label>
        <label>
          Date
          <input type="date" required max={tunisDay()} value={documentDay} onChange={(event) => setDocumentDay(event.target.value)} />
        </label>
        <label>
          {REFERENCE_LABELS[type]}
          <input required={billing} maxLength={60} value={supplierReference} onChange={(event) => setSupplierReference(event.target.value)} />
        </label>
        {type === 'invoice' || type === 'order' ? (
          <label>
            {type === 'invoice' ? 'Échéance' : 'Livraison souhaitée'}
            <input type="date" min={documentDay} value={dueDay} onChange={(event) => setDueDay(event.target.value)} />
            {type === 'invoice' ? <small>Vide : délai du fournisseur.</small> : null}
          </label>
        ) : null}
        {(goods || entersStock) && managed.length > 1 ? (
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

      {pending.some((receipt) => !used.has(receipt.reference)) ? (
        <div className="notice purchase-pending">
          <span>Réceptions à facturer :</span>
          {pending.filter((receipt) => !used.has(receipt.reference)).map((receipt) => (
            <button key={receipt.id} type="button" className="text-button" onClick={() => addReceipt(receipt)}>
              + {receipt.reference} du {dayLabel(receipt.documentDay)}
            </button>
          ))}
        </div>
      ) : null}

      <div className="table-scroll">
        <table className="purchase-lines">
          <thead>
            <tr>
              <th>Article</th>
              <th>Quantité</th>
              <th>Prix unitaire HT</th>
              <th>Remise %</th>
              <th>FODEC</th>
              <th>TVA</th>
              <th className="number">Total HT</th>
              <th aria-label="Actions" />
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
                        <select aria-label="Article" required value={line.productId} onChange={(event) => chooseProduct(line.key, event.target.value)}>
                          <option value="">Sélectionner</option>
                          {goods ? null : <option value={FREE}>Autre (transport, service…)</option>}
                          {products.map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>{candidate.name}</option>
                          ))}
                        </select>
                        {line.productId === FREE ? (
                          <input aria-label="Désignation" placeholder="Désignation" required maxLength={200} value={line.label} onChange={(event) => patch(line.key, { label: event.target.value })} />
                        ) : null}
                      </>
                    )}
                  </td>
                  <td>
                    <input
                      aria-label="Quantité" type="number" required
                      min={quantityStep(product?.unit)} step={quantityStep(product?.unit ?? 'kg')}
                      // Une livraison peut dépasser la commande ; les autres pièces, non.
                      max={line.source && type !== 'receipt' ? line.source.left : undefined}
                      value={line.quantity} onChange={(event) => patch(line.key, { quantity: event.target.value })}
                    />
                  </td>
                  <td>
                    <input aria-label="Prix unitaire HT" type="number" required min="0" step="0.001" value={line.unitCost} onChange={(event) => patch(line.key, { unitCost: event.target.value })} />
                  </td>
                  <td>
                    <input aria-label="Remise" type="number" min="0" max="100" step="0.01" value={line.discountRate} onChange={(event) => patch(line.key, { discountRate: event.target.value })} />
                  </td>
                  <td>
                    <input aria-label="FODEC 1 %" type="checkbox" checked={line.fodec} onChange={(event) => patch(line.key, { fodec: event.target.checked })} />
                  </td>
                  <td>
                    <select aria-label="TVA" value={line.vatRate} onChange={(event) => patch(line.key, { vatRate: Number(event.target.value) })}>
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
      {type === 'return' && source ? null : (
        <button type="button" className="text-button" onClick={() => setLines((current) => [...current, emptyLine()])}>
          + Ajouter une ligne
        </button>
      )}

      <div className="purchase-footer">
        <div className="form-grid stock-line">
          {billing ? (
            <>
              <label>
                Timbre fiscal (TND)
                <input type="number" min="0" max="100" step="0.001" value={stampDuty} onChange={(event) => setStampDuty(event.target.value)} />
              </label>
              <label>
                Total TTC imprimé
                <input type="number" min="0" step="0.001" value={paperTotal} onChange={(event) => setPaperTotal(event.target.value)} />
                <small>Facultatif : absorbe un écart d’arrondi du fournisseur.</small>
              </label>
            </>
          ) : null}
          <label>
            Note
            <input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
        </div>
        <dl className="purchase-totals">
          <dt>Total HT</dt><dd>{formatTnd(totals.htMillimes / 1000)}</dd>
          {totals.fodecMillimes ? <><dt>FODEC</dt><dd>{formatTnd(totals.fodecMillimes / 1000)}</dd></> : null}
          {totals.vat.filter((row) => row.rate > 0).map((row) => (
            <div key={row.rate}><dt>TVA {row.rate} %</dt><dd>{formatTnd(row.vatMillimes / 1000)}</dd></div>
          ))}
          {gap && !gapTooLarge ? <><dt>Arrondi</dt><dd>{formatTnd(gap / 1000)}</dd></> : null}
          <dt><strong>Total TTC</strong></dt>
          <dd><strong>{formatTnd((totals.totalMillimes + (gapTooLarge ? 0 : gap)) / 1000)}</strong></dd>
        </dl>
      </div>
      {gapTooLarge ? (
        <div className="notice error-notice">
          Le total imprimé diffère de {formatTnd(gap / 1000)} : vérifiez les prix, remises, FODEC et taux de TVA.
        </div>
      ) : null}
      {entersStock ? (
        <div className="notice">Les articles sans bon de réception entrent en stock avec cette facture.</div>
      ) : null}
      <div className="modal-actions">
        {type === 'order' && !order ? (
          <button type="submit" value="draft" className="secondary-button" disabled={saving}>Garder en brouillon</button>
        ) : null}
        <button type="submit" className="primary-button" disabled={saving || gapTooLarge || lines.length === 0}>
          {order ? 'Enregistrer' : 'Valider'}
        </button>
      </div>
    </form>
  );
}

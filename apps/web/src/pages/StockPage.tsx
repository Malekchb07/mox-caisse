import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { BackofficeLayout } from '../components/BackofficeLayout';
import { AdminBranch, getAdminBranches, getProducts, Product } from '../lib/api';
import { errorMessage, formatQuantity, formatTnd, quantityStep } from '../lib/quantity';
import {
  createStockDocument,
  deleteStockCountLine,
  finishStockCount,
  getStockCounts,
  getStockDocuments,
  getStockLevels,
  getWarehouses,
  openStockCount,
  saveStockCountLine,
  saveWarehouse,
  StockCount,
  StockDocument,
  StockDocumentType,
  StockLevels,
  Warehouse,
} from '../lib/stock-api';

const TABS = [
  { id: 'levels', label: 'Stock par dépôt' },
  { id: 'documents', label: 'Bons' },
  { id: 'counts', label: 'Inventaire' },
  { id: 'warehouses', label: 'Dépôts' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const DOCUMENT_LABELS: Record<StockDocumentType, string> = {
  entry: 'Entrée',
  exit: 'Sortie',
  transfer: 'Transfert',
};
const COUNT_LABELS: Record<StockCount['status'], string> = {
  open: 'En cours',
  validated: 'Validé',
  cancelled: 'Annulé',
};

const warehouseLabel = (warehouse: { name: string; branchName: string }) =>
  `${warehouse.branchName} · ${warehouse.name}`;
const signed = (value: string, positive: boolean) => (positive ? `+${value}` : value);

type SharedProps = {
  token: string;
  warehouses: Warehouse[];
  products: Product[];
  onError: (message: string) => void;
};

export function StockPage() {
  const { token } = useAuth();
  const workspace = useWorkspace();
  const isOwner = workspace.user.roles.includes('owner');
  const allowed = isOwner || workspace.user.roles.includes('manager');
  const [tab, setTab] = useState<Tab>('levels');
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [nextWarehouses, nextProducts] = await Promise.all([
        getWarehouses(token),
        getProducts(token),
      ]);
      setWarehouses(nextWarehouses);
      setProducts(nextProducts);
    } catch (failure) {
      setError(errorMessage(failure, 'Impossible de charger le stock.'));
    }
  }, [token]);
  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (!allowed) return <Navigate to="/" replace />;
  const shared = { token, warehouses, products, onError: setError };

  return (
    <BackofficeLayout>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Stock</p>
          <h1>Dépôts et inventaire</h1>
          <p className="muted">
            Suivez les quantités par dépôt, déplacez la marchandise et corrigez les écarts.
          </p>
        </div>
        <div className="filter-tabs" role="tablist">
          {TABS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={tab === item.id ? 'selected' : ''}
              onClick={() => {
                setError('');
                setTab(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {error ? <div className="notice error-notice">{error}</div> : null}
      {tab === 'levels' ? <LevelsTab {...shared} /> : null}
      {tab === 'documents' ? <DocumentsTab {...shared} /> : null}
      {tab === 'counts' ? <CountsTab {...shared} /> : null}
      {tab === 'warehouses' ? (
        <WarehousesTab {...shared} isOwner={isOwner} onChanged={() => void load()} />
      ) : null}
    </BackofficeLayout>
  );
}

function WarehouseSelect({
  label,
  warehouses,
  value,
  onChange,
}: {
  label: string;
  warehouses: Warehouse[];
  value: string;
  onChange: (id: string) => void;
}) {
  return (
    <label>
      {label}
      <select required value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">Choisir un dépôt…</option>
        {warehouses
          .filter((warehouse) => warehouse.isActive)
          .map((warehouse) => (
            <option key={warehouse.id} value={warehouse.id}>
              {warehouseLabel(warehouse)}
            </option>
          ))}
      </select>
    </label>
  );
}

function LevelsTab({ token, warehouses, onError }: SharedProps) {
  const workspace = useWorkspace();
  const [warehouseId, setWarehouseId] = useState(workspace.branch.id);
  const [levels, setLevels] = useState<StockLevels | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!warehouseId || warehouses.length === 0) return;
    let current = true;
    setLevels(null);
    getStockLevels(token, warehouseId)
      .then((next) => current && setLevels(next))
      .catch(
        (failure: unknown) => current && onError(errorMessage(failure, 'Stock indisponible.')),
      );
    return () => {
      current = false;
    };
  }, [token, warehouseId, warehouses.length, onError]);

  const search = query.trim().toLocaleLowerCase();
  const items = (levels?.items ?? []).filter((item) =>
    [item.name, item.barcode, item.category ?? ''].some((value) =>
      value.toLocaleLowerCase().includes(search),
    ),
  );

  return (
    <section className="panel">
      <div className="form-grid">
        <WarehouseSelect
          label="Dépôt"
          warehouses={warehouses}
          value={warehouseId}
          onChange={setWarehouseId}
        />
        <label>
          Rechercher
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Nom, code-barres ou famille"
          />
        </label>
      </div>
      {levels ? (
        <p>
          Valeur au coût moyen : <strong>{formatTnd(levels.totalValue)}</strong> HT
          {levels.withoutCost > 0
            ? ` · ${levels.withoutCost} article(s) sans coût connu, non compris`
            : ''}
        </p>
      ) : null}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Article</th>
              <th>Famille</th>
              <th>Quantité</th>
              <th>Coût moyen HT</th>
              <th>Valeur HT</th>
            </tr>
          </thead>
          <tbody>
            {items.map((item) => (
              <tr key={item.productId}>
                <td>{item.name}</td>
                <td className="cell-muted">{item.category ?? '—'}</td>
                <td>{formatQuantity(item.quantity, item.unit)}</td>
                <td>{item.averageCost === null ? '—' : formatTnd(item.averageCost)}</td>
                <td>{item.value === null ? '—' : formatTnd(item.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {levels && items.length === 0 ? (
        <div className="empty-state">Aucun article dans ce dépôt.</div>
      ) : null}
    </section>
  );
}

type LineDraft = { productId: string; quantity: string; unitCost: string };
const emptyLine = (): LineDraft => ({ productId: '', quantity: '', unitCost: '' });

function DocumentsTab({ token, warehouses, products, onError }: SharedProps) {
  const workspace = useWorkspace();
  const [documents, setDocuments] = useState<StockDocument[]>([]);
  const [type, setType] = useState<StockDocumentType>('entry');
  const [warehouseId, setWarehouseId] = useState(workspace.branch.id);
  const [targetId, setTargetId] = useState('');
  const [note, setNote] = useState('');
  const [lines, setLines] = useState<LineDraft[]>([emptyLine()]);
  // Gardé tant que le bon n'est pas confirmé : un renvoi ne l'applique pas deux fois.
  const [documentId, setDocumentId] = useState(newId);
  const [saving, setSaving] = useState(false);

  const load = useCallback(
    () =>
      getStockDocuments(token)
        .then(setDocuments)
        .catch((failure: unknown) => onError(errorMessage(failure, 'Bons indisponibles.'))),
    [token, onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const byId = useMemo(
    () => new Map(products.map((product) => [String(product.id), product])),
    [products],
  );
  const updateLine = (index: number, change: Partial<LineDraft>) =>
    setLines((current) =>
      current.map((line, position) => (position === index ? { ...line, ...change } : line)),
    );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    onError('');
    try {
      await createStockDocument(token, {
        id: documentId,
        type,
        warehouseId,
        ...(type === 'transfer' ? { targetWarehouseId: targetId } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        lines: lines.map((line) => ({
          productId: Number(line.productId),
          quantity: Number(line.quantity),
          ...(type === 'entry' && line.unitCost !== '' ? { unitCost: Number(line.unitCost) } : {}),
        })),
      });
      setLines([emptyLine()]);
      setNote('');
      setDocumentId(newId());
      await load();
    } catch (failure) {
      onError(errorMessage(failure, 'Le bon n’a pas été enregistré.'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <section className="panel">
        <h2>Nouveau bon</h2>
        <form onSubmit={(event) => void submit(event)}>
          <div className="form-grid">
            <label>
              Type
              <select
                value={type}
                onChange={(event) => setType(event.target.value as StockDocumentType)}
              >
                {Object.entries(DOCUMENT_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <WarehouseSelect
              label={type === 'transfer' ? 'Dépôt de départ' : 'Dépôt'}
              warehouses={warehouses.filter((warehouse) => warehouse.canManage)}
              value={warehouseId}
              onChange={setWarehouseId}
            />
            {type === 'transfer' ? (
              <WarehouseSelect
                label="Dépôt d’arrivée"
                warehouses={warehouses.filter((warehouse) => warehouse.id !== warehouseId)}
                value={targetId}
                onChange={setTargetId}
              />
            ) : null}
            <label className="form-wide">
              {type === 'exit' ? 'Motif (casse, périmé, usage interne…)' : 'Note'}
              <input
                required={type === 'exit'}
                maxLength={500}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
          </div>
          {lines.map((line, index) => (
            <div className="form-grid stock-line" key={index}>
              <label>
                Article
                <select
                  required
                  value={line.productId}
                  onChange={(event) => updateLine(index, { productId: event.target.value })}
                >
                  <option value="">Choisir un article…</option>
                  {products
                    .filter(
                      (product) =>
                        String(product.id) === line.productId ||
                        !lines.some((other) => other.productId === String(product.id)),
                    )
                    .map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Quantité
                <input
                  required
                  type="number"
                  min={quantityStep(byId.get(line.productId)?.unit)}
                  step={quantityStep(byId.get(line.productId)?.unit)}
                  value={line.quantity}
                  onChange={(event) => updateLine(index, { quantity: event.target.value })}
                />
              </label>
              {type === 'entry' ? (
                <label>
                  Coût unitaire HT (facultatif)
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    value={line.unitCost}
                    onChange={(event) => updateLine(index, { unitCost: event.target.value })}
                  />
                </label>
              ) : null}
              {lines.length > 1 ? (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    setLines((current) => current.filter((_line, position) => position !== index))
                  }
                >
                  Retirer
                </button>
              ) : null}
            </div>
          ))}
          <div className="modal-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setLines((current) => [...current, emptyLine()])}
            >
              Ajouter un article
            </button>
            <button type="submit" className="primary-button" disabled={saving}>
              {saving ? 'Enregistrement…' : 'Valider le bon'}
            </button>
          </div>
          <p className="muted">
            Un bon validé modifie le stock aussitôt et ne se corrige que par un bon inverse.
          </p>
        </form>
      </section>
      <section className="panel">
        <h2>Derniers bons</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Numéro</th>
                <th>Date</th>
                <th>Dépôt</th>
                <th>Articles</th>
                <th>Note</th>
                <th>Par</th>
              </tr>
            </thead>
            <tbody>
              {documents.map((document) => (
                <tr key={document.id}>
                  <td>
                    {document.reference}
                    <br />
                    <small className="cell-muted">{DOCUMENT_LABELS[document.type]}</small>
                  </td>
                  <td>{new Date(document.createdAt).toLocaleString('fr-FR')}</td>
                  <td>
                    {warehouseLabel(document.warehouse)}
                    {document.targetWarehouse
                      ? ` → ${warehouseLabel(document.targetWarehouse)}`
                      : ''}
                  </td>
                  <td>
                    {document.lines
                      .map(
                        (line) => `${formatQuantity(line.quantity, line.unit)} ${line.productName}`,
                      )
                      .join(', ')}
                  </td>
                  <td>{document.note ?? '—'}</td>
                  <td>{document.createdByName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {documents.length === 0 ? <div className="empty-state">Aucun bon enregistré.</div> : null}
      </section>
    </>
  );
}

function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // randomUUID n'existe pas sur une adresse http du réseau local.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

function CountsTab({ token, warehouses, products, onError }: SharedProps) {
  const workspace = useWorkspace();
  const [counts, setCounts] = useState<StockCount[]>([]);
  const [warehouseId, setWarehouseId] = useState(workspace.branch.id);
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      getStockCounts(token)
        .then(setCounts)
        .catch((failure: unknown) => onError(errorMessage(failure, 'Inventaires indisponibles.'))),
    [token, onError],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const active = counts.find(
    (count) => count.status === 'open' && count.warehouse.id === warehouseId,
  );
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    onError('');
    try {
      await action();
      await load();
      return true;
    } catch (failure) {
      onError(errorMessage(failure, 'Opération impossible.'));
      return false;
    } finally {
      setBusy(false);
    }
  };
  const addLine = async (event: FormEvent) => {
    event.preventDefault();
    if (!active) return;
    const line = { productId: Number(productId), countedQuantity: Number(quantity) };
    if (await run(() => saveStockCountLine(token, active.id, line))) {
      setProductId('');
      setQuantity('');
    }
  };
  const unit = products.find((product) => String(product.id) === productId)?.unit;

  return (
    <>
      <section className="panel">
        <h2>Inventaire physique</h2>
        <div className="form-grid">
          <WarehouseSelect
            label="Dépôt à compter"
            warehouses={warehouses.filter((warehouse) => warehouse.canManage)}
            value={warehouseId}
            onChange={setWarehouseId}
          />
        </div>
        {!active ? (
          <div className="modal-actions">
            <button
              type="button"
              className="primary-button"
              disabled={busy || !warehouseId}
              onClick={() => void run(() => openStockCount(token, warehouseId))}
            >
              Commencer l’inventaire
            </button>
          </div>
        ) : (
          <>
            <p className="muted">
              Les ventes peuvent continuer : l’écart est calculé au moment où vous comptez. Un
              article non compté garde son stock.
            </p>
            <form className="form-grid stock-line" onSubmit={(event) => void addLine(event)}>
              <label>
                Article
                <select
                  required
                  value={productId}
                  onChange={(event) => setProductId(event.target.value)}
                >
                  <option value="">Choisir un article…</option>
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name} ({product.barcode})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Quantité comptée
                <input
                  required
                  type="number"
                  min="0"
                  step={quantityStep(unit)}
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </label>
              <button type="submit" className="secondary-button" disabled={busy}>
                Ajouter
              </button>
            </form>
            <CountLines
              count={active}
              onRemove={(id) => void run(() => deleteStockCountLine(token, active.id, id))}
            />
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => {
                  if (window.confirm('Abandonner cet inventaire ? Le stock ne changera pas.')) {
                    void run(() => finishStockCount(token, active.id, 'cancel'));
                  }
                }}
              >
                Abandonner
              </button>
              <button
                type="button"
                className="primary-button"
                disabled={busy || active.lines.length === 0}
                onClick={() => {
                  if (window.confirm('Valider l’inventaire et corriger le stock ?')) {
                    void run(() => finishStockCount(token, active.id, 'validate'));
                  }
                }}
              >
                Valider et corriger le stock
              </button>
            </div>
          </>
        )}
      </section>
      <section className="panel">
        <h2>Inventaires précédents</h2>
        {counts
          .filter((count) => count.status !== 'open')
          .map((count) => (
            <details key={count.id}>
              <summary>
                {new Date(count.createdAt).toLocaleString('fr-FR')} ·{' '}
                {warehouseLabel(count.warehouse)} · {COUNT_LABELS[count.status]} · écart{' '}
                {formatTnd(count.differenceValue)} HT · {count.createdByName}
              </summary>
              <CountLines count={count} />
            </details>
          ))}
        {counts.every((count) => count.status === 'open') ? (
          <div className="empty-state">Aucun inventaire terminé.</div>
        ) : null}
      </section>
    </>
  );
}

function CountLines({
  count,
  onRemove,
}: {
  count: StockCount;
  onRemove?: (productId: number) => void;
}) {
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Article</th>
            <th>Théorique</th>
            <th>Compté</th>
            <th>Écart</th>
            {onRemove ? <th /> : null}
          </tr>
        </thead>
        <tbody>
          {count.lines.map((line) => (
            <tr key={line.productId}>
              <td>{line.productName}</td>
              <td>{formatQuantity(line.expectedQuantity, line.unit)}</td>
              <td>{formatQuantity(line.countedQuantity, line.unit)}</td>
              <td>
                <span className={`stock-pill ${line.difference === 0 ? 'stock-ok' : 'stock-low'}`}>
                  {signed(formatQuantity(line.difference, line.unit), line.difference > 0)}
                </span>
              </td>
              {onRemove ? (
                <td>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => onRemove(line.productId)}
                  >
                    Retirer
                  </button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WarehousesTab({
  token,
  warehouses,
  onError,
  isOwner,
  onChanged,
}: SharedProps & { isOwner: boolean; onChanged: () => void }) {
  const workspace = useWorkspace();
  const [branches, setBranches] = useState<AdminBranch[]>([]);
  const [branchId, setBranchId] = useState(workspace.branch.id);
  const [name, setName] = useState('');

  useEffect(() => {
    if (!isOwner) return;
    getAdminBranches(token)
      .then(setBranches)
      .catch((failure: unknown) => onError(errorMessage(failure, 'Établissements indisponibles.')));
  }, [token, isOwner, onError]);

  const run = async (action: () => Promise<unknown>) => {
    onError('');
    try {
      await action();
      setName('');
      onChanged();
    } catch (failure) {
      onError(errorMessage(failure, 'Modification impossible.'));
    }
  };

  return (
    <section className="panel">
      <h2>Dépôts</h2>
      <p className="muted">
        Les ventes sortent du dépôt de vente de l’établissement. Ajoutez une réserve pour la
        marchandise qui n’est pas encore en magasin.
      </p>
      {isOwner ? (
        <form
          className="form-grid stock-line"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => saveWarehouse(token, null, { name, branchId }));
          }}
        >
          <label>
            Établissement
            <select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Nom du dépôt
            <input
              required
              maxLength={100}
              value={name}
              placeholder="Ex. Réserve"
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <button type="submit" className="primary-button">
            Ajouter
          </button>
        </form>
      ) : null}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Établissement</th>
              <th>Dépôt</th>
              <th>Rôle</th>
              <th>État</th>
              {isOwner ? <th /> : null}
            </tr>
          </thead>
          <tbody>
            {warehouses.map((warehouse) => (
              <tr key={warehouse.id}>
                <td>{warehouse.branchName}</td>
                <td>{warehouse.name}</td>
                <td>{warehouse.isMain ? 'Dépôt de vente' : 'Réserve'}</td>
                <td>{warehouse.isActive ? 'Actif' : 'Désactivé'}</td>
                {isOwner ? (
                  <td>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        const next = window.prompt('Nouveau nom du dépôt', warehouse.name)?.trim();
                        if (next)
                          void run(() => saveWarehouse(token, warehouse.id, { name: next }));
                      }}
                    >
                      Renommer
                    </button>
                    {!warehouse.isMain ? (
                      <button
                        type="button"
                        className="text-button"
                        onClick={() =>
                          void run(() =>
                            saveWarehouse(token, warehouse.id, { isActive: !warehouse.isActive }),
                          )
                        }
                      >
                        {warehouse.isActive ? 'Désactiver' : 'Réactiver'}
                      </button>
                    ) : null}
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

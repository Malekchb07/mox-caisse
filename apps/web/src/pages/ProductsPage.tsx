import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';

import { STOCK_MOVEMENT_LABELS, type ProductUnit } from '@caisse/types';

import { BackofficeLayout } from '../components/BackofficeLayout';
import { useAuth, useWorkspace } from '../auth/AuthContext';
import {
  createProduct,
  adjustProductStock,
  deleteProduct,
  deleteProductImage,
  getInventoryAlerts,
  getProductImageUrl,
  getProducts,
  getStockMovements,
  Product,
  ProductInput,
  StockMovement,
  updateProduct,
  uploadProductImage,
} from '../lib/api';
import { formatQuantity, quantityStep, UNIT_LABELS } from '../lib/quantity';
import { FamiliesPanel, ImportExportPanel } from './ProductsTools';

const EMPTY_PRODUCT: ProductInput = {
  name: '',
  price: 0,
  barcode: '',
  category: '',
  unit: 'piece',
  stock: 0,
  lowStockThreshold: 5,
  taxRate: 19,
};

const VAT_RATE_OPTIONS = [
  { value: 19, label: '19 % — taux normal' },
  { value: 13, label: '13 %' },
  { value: 7, label: '7 %' },
  { value: 0, label: '0 % — exonéré' },
];

/** Marge sur le prix de vente hors taxes, au coût moyen. */
function marginLabel(product: Product): string {
  if (product.averageCost == null) return '—';
  const net = product.price / (1 + product.taxRate / 100);
  return `${(((net - product.averageCost) / net) * 100).toFixed(1).replace('.', ',')} %`;
}

export function ProductsPage() {
  const { token } = useAuth();
  const workspace = useWorkspace();
  const canAdjustStock = workspace.user.roles.some(
    (role) => role === 'manager' || role === 'owner',
  );
  const [products, setProducts] = useState<Product[]>([]);
  const [stockAlerts, setStockAlerts] = useState<Product[]>([]);
  const [stockAlertsError, setStockAlertsError] = useState('');
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [stockMovementsError, setStockMovementsError] = useState('');
  const [stockEntry, setStockEntry] = useState('');
  const [stockNote, setStockNote] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<Product | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<ProductInput>(EMPTY_PRODUCT);
  const [image, setImage] = useState<File | null>(null);
  const [removeImage, setRemoveImage] = useState(false);
  const [previewUrl, setPreviewUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const loadedProducts = await getProducts(token);
      setProducts(loadedProducts);
      try {
        setStockAlerts(await getInventoryAlerts(token));
        setStockAlertsError('');
      } catch (alertError) {
        setStockAlertsError(
          alertError instanceof Error ? alertError.message : 'Impossible de charger les alertes.',
        );
      }
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : 'Impossible de charger les produits.',
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    if (!image) {
      setPreviewUrl('');
      return;
    }
    const url = URL.createObjectURL(image);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const filteredProducts = useMemo(() => {
    const search = query.trim().toLocaleLowerCase();
    if (!search) return products;
    return products.filter((product) =>
      [product.name, product.barcode, product.category ?? ''].some((value) =>
        value.toLocaleLowerCase().includes(search),
      ),
    );
  }, [products, query]);

  const openNewProduct = () => {
    setFormOpen(true);
    setEditing(null);
    setForm(EMPTY_PRODUCT);
    setImage(null);
    setRemoveImage(false);
    setFormError('');
    setStockEntry('');
    setStockNote('');
    setStockMovements([]);
    setStockMovementsError('');
  };

  const openEditProduct = (product: Product) => {
    setFormOpen(true);
    setEditing(product);
    setForm({
      name: product.name,
      price: product.price,
      barcode: product.barcode,
      category: product.category ?? '',
      unit: product.unit,
      purchasePrice: product.purchasePrice,
      stock: product.stock,
      lowStockThreshold: product.lowStockThreshold,
      taxRate: product.taxRate ?? 19,
    });
    setImage(null);
    setRemoveImage(false);
    setFormError('');
    setStockEntry('');
    setStockNote('');
    setStockMovements([]);
    setStockMovementsError('');
    void getStockMovements(token, product.id)
      .then(setStockMovements)
      .catch((movementError: unknown) =>
        setStockMovementsError(
          movementError instanceof Error
            ? movementError.message
            : 'Impossible de charger l’historique de stock.',
        ),
      );
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
    setImage(null);
    setRemoveImage(false);
    setFormError('');
    setStockEntry('');
    setStockNote('');
    setStockMovements([]);
    setStockMovementsError('');
  };

  const saveProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    const payload: ProductInput = {
      ...form,
      name: form.name.trim(),
      barcode: form.barcode.trim(),
      category: form.category?.trim() || null,
      price: Number(form.price),
      stock: form.stock === null || form.stock === undefined ? null : Number(form.stock),
      lowStockThreshold: Number(form.lowStockThreshold),
      taxRate: Number(form.taxRate),
    };

    try {
      if (Math.round(payload.price * 1000) / 1000 !== payload.price) {
        throw new Error('Le prix ne peut pas dépasser 3 décimales (millimes).');
      }
      const validQuantity = (value: number) =>
        payload.unit === 'piece'
          ? Number.isInteger(value)
          : Number.isFinite(value) && Math.round(value * 1000) / 1000 === value;
      const quantityRule =
        payload.unit === 'piece' ? 'un nombre entier' : 'un nombre de 3 décimales au plus';
      if (!(payload.lowStockThreshold >= 0)) {
        throw new Error('Le seuil d’alerte doit être positif ou nul.');
      }
      if (payload.stock !== null && (!validQuantity(payload.stock) || payload.stock < 0)) {
        throw new Error(`Le stock doit être ${quantityRule}, positif ou nul.`);
      }
      const entryQuantity = stockEntry.trim() ? Number(stockEntry) : 0;
      if (stockEntry.trim() && (!validQuantity(entryQuantity) || entryQuantity <= 0)) {
        throw new Error(`La quantité ajoutée doit être ${quantityRule}, supérieur à zéro.`);
      }
      const stockChanged = Boolean(editing && payload.stock !== editing.stock);
      if (stockChanged && payload.stock === null) {
        throw new Error('Le suivi du stock ne peut pas être désactivé depuis cette fenêtre.');
      }
      if (stockChanged && entryQuantity > 0) {
        throw new Error('Choisissez soit une correction, soit une entrée de stock.');
      }
      if (stockChanged && !stockNote.trim()) {
        throw new Error('Une justification est obligatoire pour une correction.');
      }

      const { stock: _stock, ...productFields } = payload;
      let saved = editing
        ? await updateProduct(token, editing.id, productFields)
        : await createProduct(token, payload);
      setProducts((current) =>
        editing
          ? current.map((product) => (product.id === saved.id ? saved : product))
          : [...current, saved].sort((a, b) => a.name.localeCompare(b.name)),
      );
      if (!editing) setEditing(saved);
      if (editing && stockChanged) {
        const correctedStock = payload.stock;
        if (correctedStock === null) {
          throw new Error('Le stock doit rester suivi lors d’une correction.');
        }
        saved = await adjustProductStock(token, editing.id, {
          quantity: correctedStock,
          reason: 'correction',
          expectedStock: editing.stock,
          note: stockNote.trim(),
        });
      } else if (editing && entryQuantity > 0) {
        saved = await adjustProductStock(token, editing.id, {
          quantity: entryQuantity,
          reason: 'entry',
          expectedStock: editing.stock,
          note: stockNote.trim() || undefined,
        });
      }
      if (editing) setEditing(saved);
      setProducts((current) =>
        current.map((product) => (product.id === saved.id ? saved : product)),
      );
      if (editing && entryQuantity > 0) setStockEntry('');
      if (editing && (stockChanged || entryQuantity > 0)) {
        try {
          setStockMovements(await getStockMovements(token, editing.id));
          setStockMovementsError('');
        } catch (movementError) {
          setStockMovementsError(
            movementError instanceof Error
              ? movementError.message
              : 'Mouvement enregistré, mais historique indisponible.',
          );
        }
      }
      try {
        setStockAlerts(await getInventoryAlerts(token));
        setStockAlertsError('');
      } catch (alertError) {
        setStockAlertsError(
          alertError instanceof Error ? alertError.message : 'Alertes de stock indisponibles.',
        );
      }
      if (image) {
        saved = await uploadProductImage(token, saved.id, image);
      } else if (removeImage && editing?.imageUrl) {
        saved = await deleteProductImage(token, saved.id);
      }
      setProducts((current) =>
        editing
          ? current.map((product) => (product.id === saved.id ? saved : product))
          : current.map((product) => (product.id === saved.id ? saved : product)),
      );
      closeForm();
    } catch (saveError) {
      setFormError(
        saveError instanceof Error ? saveError.message : 'Impossible d’enregistrer le produit.',
      );
    } finally {
      setSaving(false);
    }
  };

  const removeProduct = async (product: Product) => {
    if (!window.confirm(`Supprimer « ${product.name} » du catalogue ?`)) return;
    setDeletingId(product.id);
    setError('');
    try {
      await deleteProduct(token, product.id);
      setProducts((current) => current.filter((item) => item.id !== product.id));
      setStockAlerts((current) => current.filter((item) => item.id !== product.id));
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : 'Impossible de supprimer le produit.',
      );
    } finally {
      setDeletingId(null);
    }
  };

  const lowStockCount = stockAlerts.length;

  return (
    <BackofficeLayout>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Catalogue</p>
          <h1>Produits</h1>
          <p className="muted">
            Gérez les articles, les prix, le stock et les photos de votre établissement.
          </p>
        </div>
        <button type="button" className="primary-button" onClick={openNewProduct}>
          ＋ Nouveau produit
        </button>
      </div>

      <section className="metric-row product-metrics">
        <article className="metric-card">
          <span>Produits au catalogue</span>
          <strong>{products.length}</strong>
          <small>Articles enregistrés</small>
        </article>
        <article className="metric-card warning-metric">
          <span>Stock faible</span>
          <strong>{lowStockCount}</strong>
          <small>Seuil configuré par produit</small>
        </article>
        <article className="metric-card">
          <span>Familles</span>
          <strong>{new Set(products.map((p) => p.category).filter(Boolean)).size}</strong>
          <small>Familles utilisées</small>
        </article>
      </section>

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Alertes de stock</h2>
            <p className="muted">{stockAlerts.length} produit(s) sous leur seuil</p>
          </div>
        </div>
        {stockAlertsError ? <div className="notice error-notice">{stockAlertsError}</div> : null}
        {stockAlerts.length === 0 ? (
          <div className="empty-state">Aucun produit sous son seuil d’alerte.</div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Produit</th>
                  <th>Stock</th>
                  <th>Seuil</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {stockAlerts.map((product) => (
                  <tr key={product.id}>
                    <td>{product.name}</td>
                    <td>
                      {product.stock === 0
                        ? 'Rupture'
                        : formatQuantity(product.stock ?? 0, product.unit)}
                    </td>
                    <td>{formatQuantity(product.lowStockThreshold, product.unit)}</td>
                    <td>
                      <button
                        type="button"
                        className="text-button"
                        onClick={() => openEditProduct(product)}
                      >
                        Ajuster
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Catalogue des produits</h2>
            <p className="muted">{filteredProducts.length} résultat(s)</p>
          </div>
          <label className="search-field">
            <span aria-hidden="true">⌕</span>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Rechercher un produit…"
            />
          </label>
        </div>
        {error ? (
          <div className="notice error-notice">
            {error}
            <button className="text-button" onClick={() => void loadProducts()}>
              Réessayer
            </button>
          </div>
        ) : null}
        {loading ? (
          <div className="empty-state">Chargement du catalogue…</div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Produit</th>
                  <th>Code-barres</th>
                  <th>Famille</th>
                  <th>Prix TTC</th>
                  {canAdjustStock ? <th>Marge HT</th> : null}
                  <th>Stock</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((product) => {
                  const imageUrl = getProductImageUrl(product.imageUrl);
                  return (
                    <tr key={product.id}>
                      <td>
                        <div className="product-cell">
                          {imageUrl ? (
                            <img src={imageUrl} alt="" />
                          ) : (
                            <span className="product-placeholder">
                              {product.name.slice(0, 1).toUpperCase()}
                            </span>
                          )}
                          <strong>{product.name}</strong>
                        </div>
                      </td>
                      <td className="cell-muted">{product.barcode}</td>
                      <td>{product.category || <span className="cell-muted">—</span>}</td>
                      <td className="price-cell">{product.price.toFixed(3)} TND</td>
                      {canAdjustStock ? <td>{marginLabel(product)}</td> : null}
                      <td>
                        {product.stock === null ? (
                          <span className="stock-pill stock-untracked">Non suivi</span>
                        ) : (
                          <span
                            className={`stock-pill ${product.stock <= product.lowStockThreshold ? 'stock-low' : 'stock-ok'}`}
                          >
                            {formatQuantity(product.stock, product.unit)} en stock
                          </span>
                        )}
                        {product.totalStock !== undefined &&
                        product.totalStock !== product.stock ? (
                          <small className="cell-muted">
                            {' '}
                            {formatQuantity(product.totalStock ?? 0, product.unit)} au total
                          </small>
                        ) : null}
                      </td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            className="icon-button"
                            onClick={() => openEditProduct(product)}
                            aria-label={`Modifier ${product.name}`}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            className="icon-button danger-action"
                            disabled={deletingId === product.id}
                            onClick={() => void removeProduct(product)}
                            aria-label={`Supprimer ${product.name}`}
                          >
                            ⌫
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!filteredProducts.length && !error ? (
                  <tr>
                    <td colSpan={canAdjustStock ? 7 : 6}>
                      <div className="empty-state">
                        {products.length
                          ? 'Aucun produit ne correspond à la recherche.'
                          : 'Votre catalogue est vide. Ajoutez votre premier produit.'}
                      </div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canAdjustStock ? (
        <>
          <FamiliesPanel onChanged={() => void loadProducts()} />
          <ImportExportPanel onImported={() => void loadProducts()} />
        </>
      ) : null}

      {formOpen ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !saving) closeForm();
          }}
        >
          <form className="product-modal" onSubmit={saveProduct}>
            <div className="modal-heading">
              <div>
                <p className="eyebrow">{editing ? 'Modifier' : 'Nouveau'}</p>
                <h2>{editing ? 'Modifier le produit' : 'Ajouter un produit'}</h2>
              </div>
              <button type="button" className="icon-button" onClick={closeForm} aria-label="Fermer">
                ×
              </button>
            </div>
            <div className="form-grid">
              <label className="form-wide">
                Nom du produit
                <input
                  required
                  maxLength={120}
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  placeholder="Ex. Café express"
                />
              </label>
              <label>
                Prix TTC (TND)
                <input
                  required
                  type="number"
                  min="0.001"
                  step="0.001"
                  value={form.price || ''}
                  onChange={(event) => setForm({ ...form, price: Number(event.target.value) })}
                />
              </label>
              <label>
                TVA (prix TTC)
                <select
                  value={form.taxRate}
                  onChange={(event) => setForm({ ...form, taxRate: Number(event.target.value) })}
                >
                  {VAT_RATE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Vendu
                <select
                  value={form.unit}
                  onChange={(event) =>
                    setForm({ ...form, unit: event.target.value as ProductUnit })
                  }
                >
                  {Object.entries(UNIT_LABELS).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {canAdjustStock ? (
                <label>
                  Prix d’achat HT (TND)
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    value={form.purchasePrice ?? ''}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        purchasePrice:
                          event.target.value === '' ? null : Number(event.target.value),
                      })
                    }
                  />
                  {editing?.averageCost != null ? (
                    <small>Coût moyen : {editing.averageCost.toFixed(3)} TND</small>
                  ) : null}
                </label>
              ) : null}
              <label>
                Stock du magasin
                <input
                  type="number"
                  min="0"
                  step={quantityStep(form.unit)}
                  value={form.stock ?? ''}
                  placeholder="Non suivi"
                  onChange={(event) =>
                    setForm({
                      ...form,
                      stock: event.target.value === '' ? null : Number(event.target.value),
                    })
                  }
                  disabled={Boolean(editing && !canAdjustStock)}
                />
              </label>
              <label>
                Seuil d’alerte
                <input
                  type="number"
                  min="0"
                  step={quantityStep(form.unit)}
                  value={form.lowStockThreshold}
                  onChange={(event) =>
                    setForm({ ...form, lowStockThreshold: Number(event.target.value) })
                  }
                />
              </label>
              {editing && canAdjustStock ? (
                <>
                  <label>
                    Entrée de stock
                    <input
                      type="number"
                      min={quantityStep(form.unit)}
                      step={quantityStep(form.unit)}
                      value={stockEntry}
                      onChange={(event) => setStockEntry(event.target.value)}
                    />
                  </label>
                  <label className="form-wide">
                    Motif de correction ou note d’entrée
                    <input
                      maxLength={500}
                      value={stockNote}
                      onChange={(event) => setStockNote(event.target.value)}
                    />
                    <small>Une justification est obligatoire pour corriger le stock.</small>
                  </label>
                </>
              ) : null}
              <label>
                Code-barres
                <input
                  required
                  value={form.barcode}
                  onChange={(event) => setForm({ ...form, barcode: event.target.value })}
                />
              </label>
              <label>
                Famille
                <input
                  list="product-families"
                  maxLength={100}
                  value={form.category ?? ''}
                  onChange={(event) => setForm({ ...form, category: event.target.value })}
                  placeholder="Ex. Boissons"
                />
                <datalist id="product-families">
                  {[...new Set(products.map((product) => product.category).filter(Boolean))].map(
                    (name) => (
                      <option key={name} value={name ?? ''} />
                    ),
                  )}
                </datalist>
              </label>
              <label className="form-wide">
                Photo du produit
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(event) => {
                    setImage(event.target.files?.[0] ?? null);
                    setRemoveImage(false);
                  }}
                />
                <small>JPEG, PNG ou WebP, 5 Mo maximum.</small>
              </label>
            </div>
            {editing ? (
              <section className="panel">
                <h3>Historique des mouvements de stock</h3>
                {stockMovementsError ? (
                  <div className="notice error-notice">{stockMovementsError}</div>
                ) : stockMovements.length === 0 ? (
                  <p className="muted">Aucun mouvement enregistré.</p>
                ) : (
                  <ul>
                    {stockMovements.map((movement) => {
                      const userName = [movement.user?.firstName, movement.user?.lastName]
                        .filter(Boolean)
                        .join(' ');
                      return (
                        <li key={movement.id}>
                          {new Date(movement.createdAt).toLocaleString('fr-FR')} ·{' '}
                          {STOCK_MOVEMENT_LABELS[movement.reason]} ·{' '}
                          {movement.quantityDelta > 0 ? '+' : ''}
                          {formatQuantity(movement.quantityDelta, editing.unit)}
                          {movement.warehouse ? ` · ${movement.warehouse.name}` : ''}
                          {movement.note ? ` · ${movement.note}` : ''}
                          {userName || movement.user?.email
                            ? ` · ${userName || movement.user?.email}`
                            : ''}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            ) : null}
            {previewUrl || (!removeImage && editing?.imageUrl) ? (
              <div className="image-preview">
                <img
                  src={previewUrl || getProductImageUrl(editing?.imageUrl ?? null)}
                  alt="Aperçu du produit"
                />
                {editing?.imageUrl ? (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setImage(null);
                      setRemoveImage(true);
                    }}
                  >
                    Retirer la photo
                  </button>
                ) : null}
              </div>
            ) : null}
            {removeImage ? (
              <div className="notice">La photo sera supprimée à l’enregistrement.</div>
            ) : null}
            {formError ? <p className="error">{formError}</p> : null}
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                disabled={saving}
                onClick={closeForm}
              >
                Annuler
              </button>
              <button type="submit" className="primary-button" disabled={saving}>
                {saving ? 'Enregistrement…' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </BackofficeLayout>
  );
}

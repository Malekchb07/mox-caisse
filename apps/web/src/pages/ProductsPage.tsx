import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';

import { BackofficeLayout } from '../components/BackofficeLayout';
import { useAuth } from '../auth/AuthContext';
import {
  createProduct,
  deleteProduct,
  deleteProductImage,
  getProductImageUrl,
  getProducts,
  Product,
  ProductInput,
  updateProduct,
  uploadProductImage,
} from '../lib/api';

const EMPTY_PRODUCT: ProductInput = {
  name: '',
  price: 0,
  barcode: '',
  category: '',
  stock: 0,
};

export function ProductsPage() {
  const { token } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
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
      setProducts(await getProducts(token));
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
  };

  const openEditProduct = (product: Product) => {
    setFormOpen(true);
    setEditing(product);
    setForm({
      name: product.name,
      price: product.price,
      barcode: product.barcode,
      category: product.category ?? '',
      stock: product.stock,
    });
    setImage(null);
    setRemoveImage(false);
    setFormError('');
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
    setImage(null);
    setRemoveImage(false);
    setFormError('');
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
    };

    try {
      let saved = editing
        ? await updateProduct(token, editing.id, payload)
        : await createProduct(token, payload);
      setProducts((current) =>
        editing
          ? current.map((product) => (product.id === saved.id ? saved : product))
          : [...current, saved].sort((a, b) => a.name.localeCompare(b.name)),
      );
      if (!editing) setEditing(saved);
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
    } catch (deleteError) {
      setError(
        deleteError instanceof Error ? deleteError.message : 'Impossible de supprimer le produit.',
      );
    } finally {
      setDeletingId(null);
    }
  };

  const lowStockCount = products.filter(
    (product) => product.stock !== null && product.stock <= 5,
  ).length;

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
          <small>5 unités ou moins</small>
        </article>
        <article className="metric-card">
          <span>Catégories</span>
          <strong>{new Set(products.map((p) => p.category).filter(Boolean)).size}</strong>
          <small>Catégories utilisées</small>
        </article>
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
                  <th>Catégorie</th>
                  <th>Prix</th>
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
                      <td>
                        {product.stock === null ? (
                          <span className="stock-pill stock-untracked">Non suivi</span>
                        ) : (
                          <span
                            className={`stock-pill ${product.stock <= 5 ? 'stock-low' : 'stock-ok'}`}
                          >
                            {product.stock} en stock
                          </span>
                        )}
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
                    <td colSpan={6}>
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
                Prix (TND)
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
                Stock
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={form.stock ?? ''}
                  placeholder="Non suivi"
                  onChange={(event) =>
                    setForm({
                      ...form,
                      stock: event.target.value === '' ? null : Number(event.target.value),
                    })
                  }
                />
              </label>
              <label>
                Code-barres
                <input
                  required
                  value={form.barcode}
                  onChange={(event) => setForm({ ...form, barcode: event.target.value })}
                />
              </label>
              <label>
                Catégorie
                <input
                  value={form.category ?? ''}
                  onChange={(event) => setForm({ ...form, category: event.target.value })}
                  placeholder="Ex. Boissons"
                />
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

import { useRegisters } from '../auth/RegisterContext';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { BackofficeLayout } from '../components/BackofficeLayout';
import { useAuth, useWorkspace } from '../auth/AuthContext';
import {
  CashSession,
  closeCashSession,
  createCashMovement,
  createPurchase,
  createSupplier,
  getCashSessions,
  getCurrentCashSession,
  getProducts,
  getPurchases,
  getSuppliers,
  openCashSession,
  Product,
  Purchase,
  receivePurchase,
  Supplier,
} from '../lib/api';
import { quantityStep } from '../lib/quantity';

const money = new Intl.NumberFormat('fr-TN', {
  style: 'currency',
  currency: 'TND',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const dateTime = new Intl.DateTimeFormat('fr-TN', { dateStyle: 'medium', timeStyle: 'short' });

type PurchaseLineDraft = { productId: string; quantity: string; unitCost: string };
const emptyPurchaseLine = (): PurchaseLineDraft => ({ productId: '', quantity: '1', unitCost: '' });

const SESSION_METHOD_LABELS: Record<string, string> = {
  cash: 'Espèces',
  card: 'Carte',
  mobile: 'Paiement mobile',
};

export function OperationsPage() {
  const { token } = useAuth();
  const workspace = useWorkspace();
  const isManager = workspace.user.roles.some((role) => ['manager', 'owner'].includes(role));
  const [session, setSession] = useState<CashSession | null>(null);
  const [sessionHistory, setSessionHistory] = useState<CashSession[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [openingFloat, setOpeningFloat] = useState('0');
  const [closingCash, setClosingCash] = useState('');
  const [movementType, setMovementType] = useState<'cash_in' | 'cash_out'>('cash_in');
  const [movementAmount, setMovementAmount] = useState('');
  const [movementReason, setMovementReason] = useState('');
  const [supplierForm, setSupplierForm] = useState({ name: '', phone: '', email: '' });
  const [supplierId, setSupplierId] = useState('');
  const [purchaseLines, setPurchaseLines] = useState<PurchaseLineDraft[]>([emptyPurchaseLine()]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { current: register, activeRegisters } = useRegisters();
  // Avec plusieurs caisses, le tiroir affiché est celui de la caisse de ce poste.
  const registerMissing = activeRegisters.length > 1 && !register;
  const registerId = register?.id ?? null;
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [current, sessions, supplierRows, purchaseRows, productRows] = await Promise.all([
        registerMissing ? Promise.resolve(null) : getCurrentCashSession(token),
        getCashSessions(token),
        getSuppliers(token),
        getPurchases(token),
        getProducts(token),
      ]);
      setSession(current);
      setSessionHistory(sessions);
      setSuppliers(supplierRows);
      setPurchases(purchaseRows);
      setProducts(productRows);
      setSupplierId((current) => current || supplierRows[0]?.id || '');
      setPurchaseLines((current) =>
        current.map((line) => ({
          ...line,
          productId: line.productId || String(productRows[0]?.id ?? ''),
        })),
      );
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : 'Impossible de charger les opérations.',
      );
    } finally {
      setLoading(false);
    }
    // registerId : recharger quand le poste change de caisse.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, registerMissing, registerId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const runAction = async (action: () => Promise<void>, successMessage: string) => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(successMessage);
      await loadData();
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'L’opération a échoué.');
    } finally {
      setSaving(false);
    }
  };

  const handleOpenSession = (event: FormEvent) => {
    event.preventDefault();
    void runAction(async () => {
      await openCashSession(token, Number(openingFloat));
    }, 'Session de caisse ouverte.');
  };

  const handleMovement = (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    void runAction(async () => {
      await createCashMovement(token, session.id, {
        type: movementType,
        amount: Number(movementAmount),
        reason: movementReason.trim(),
      });
      setMovementAmount('');
      setMovementReason('');
    }, 'Mouvement de caisse enregistré.');
  };

  const handleCloseSession = (event: FormEvent) => {
    event.preventDefault();
    if (!session) return;
    void runAction(async () => {
      await closeCashSession(token, session.id, Number(closingCash));
      setClosingCash('');
    }, 'Session clôturée et rapprochée.');
  };

  const handleCreateSupplier = (event: FormEvent) => {
    event.preventDefault();
    void runAction(async () => {
      const saved = await createSupplier(token, {
        name: supplierForm.name.trim(),
        phone: supplierForm.phone.trim() || undefined,
        email: supplierForm.email.trim() || undefined,
      });
      setSupplierForm({ name: '', phone: '', email: '' });
      setSupplierId(saved.id);
    }, 'Fournisseur ajouté.');
  };

  const unitOf = (productId: string) =>
    products.find((product) => String(product.id) === productId)?.unit;
  const updatePurchaseLine = (index: number, patch: Partial<PurchaseLineDraft>) => {
    setPurchaseLines((current) =>
      current.map((line, lineIndex) => (lineIndex === index ? { ...line, ...patch } : line)),
    );
  };

  const handleCreatePurchase = (event: FormEvent) => {
    event.preventDefault();
    void runAction(async () => {
      await createPurchase(token, {
        supplierId,
        items: purchaseLines.map((line) => ({
          productId: Number(line.productId),
          quantity: Number(line.quantity),
          unitCost: Number(line.unitCost),
        })),
      });
      setPurchaseLines([emptyPurchaseLine()]);
    }, 'Bon d’achat créé en brouillon.');
  };

  const handleReceive = (purchase: Purchase) => {
    void runAction(async () => {
      await receivePurchase(token, purchase.id);
    }, 'Réception enregistrée et stock mis à jour.');
  };

  if (!isManager) {
    return (
      <BackofficeLayout>
        <div className="page-heading">
          <div>
            <p className="eyebrow">Opérations</p>
            <h1>Accès réservé</h1>
            <p className="muted">Les sessions de caisse et les achats sont réservés aux gérants.</p>
          </div>
        </div>
      </BackofficeLayout>
    );
  }

  return (
    <BackofficeLayout>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Gestion financière et stock</p>
          <h1>Caisse et approvisionnement</h1>
          <p className="muted">{workspace.branch.name}</p>
        </div>
        <button
          type="button"
          className="secondary-button"
          onClick={() => void loadData()}
          disabled={loading}
        >
          Actualiser
        </button>
      </div>

      {error ? (
        <p role="alert" className="error-message">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="success-message">
          {notice}
        </p>
      ) : null}

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Session de caisse{register && activeRegisters.length > 1 ? ` · ${register.name}` : ''}</h2>
            <p className="muted">
              {registerMissing
                ? 'Plusieurs caisses dans cet établissement : choisissez la caisse de ce poste dans le menu de gauche.'
                : session
                  ? `Ouverte le ${dateTime.format(new Date(session.openedAt))}`
                  : 'Aucune session ouverte pour cette caisse.'}
            </p>
          </div>
          {session ? (
            <strong>Espèces attendues : {money.format(session.expectedCash)}</strong>
          ) : null}
        </div>

        {registerMissing ? null : !session ? (
          <form className="product-form" onSubmit={handleOpenSession}>
            <div className="form-grid">
              <label>
                Fond de caisse initial (TND)
                <input
                  type="number"
                  min="0"
                  step="0.001"
                  required
                  value={openingFloat}
                  onChange={(event) => setOpeningFloat(event.target.value)}
                />
              </label>
            </div>
            <button type="submit" className="primary-button" disabled={saving}>
              Ouvrir la session
            </button>
          </form>
        ) : (
          <>
            <div className="metric-row">
              <article className="metric-card">
                <span>Fond initial</span>
                <strong>{money.format(session.openingFloat)}</strong>
              </article>
              <article className="metric-card">
                <span>Mouvements</span>
                <strong>{session.movements.length}</strong>
              </article>
              <article className="metric-card">
                <span>Espèces attendues</span>
                <strong>{money.format(session.expectedCash)}</strong>
              </article>
            </div>
            {session.summary ? (
              <div className="metric-row">
                {session.summary.payments.map((row) => (
                  <article className="metric-card" key={row.method}>
                    <span>{SESSION_METHOD_LABELS[row.method] ?? row.method}</span>
                    <strong>{money.format(row.amount)}</strong>
                    <small>{row.count} encaissement(s)</small>
                  </article>
                ))}
                <article className="metric-card">
                  <span>Remboursements en espèces</span>
                  <strong>{money.format(session.summary.cashRefunds.amount)}</strong>
                  <small>{session.summary.cashRefunds.count} sortie(s) du tiroir</small>
                </article>
              </div>
            ) : null}
            <form className="product-form" onSubmit={handleMovement}>
              <h3>Entrée ou sortie d’espèces</h3>
              <div className="form-grid">
                <label>
                  Type
                  <select
                    value={movementType}
                    onChange={(event) =>
                      setMovementType(event.target.value as 'cash_in' | 'cash_out')
                    }
                  >
                    <option value="cash_in">Entrée</option>
                    <option value="cash_out">Sortie</option>
                  </select>
                </label>
                <label>
                  Montant (TND)
                  <input
                    type="number"
                    min="0.001"
                    step="0.001"
                    required
                    value={movementAmount}
                    onChange={(event) => setMovementAmount(event.target.value)}
                  />
                </label>
                <label>
                  Motif
                  <input
                    required
                    maxLength={120}
                    value={movementReason}
                    onChange={(event) => setMovementReason(event.target.value)}
                  />
                </label>
              </div>
              <button type="submit" className="secondary-button" disabled={saving}>
                Enregistrer le mouvement
              </button>
            </form>
            <form className="product-form" onSubmit={handleCloseSession}>
              <h3>Clôture et rapprochement</h3>
              <div className="form-grid">
                <label>
                  Espèces comptées (TND)
                  <input
                    type="number"
                    min="0"
                    step="0.001"
                    required
                    value={closingCash}
                    onChange={(event) => setClosingCash(event.target.value)}
                  />
                </label>
              </div>
              <p className="muted">
                Écart calculé :{' '}
                {closingCash ? money.format(Number(closingCash) - session.expectedCash) : '—'}
              </p>
              <button type="submit" className="primary-button" disabled={saving}>
                Clôturer la session
              </button>
            </form>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Heure</th>
                    <th>Type</th>
                    <th>Motif</th>
                    <th>Montant</th>
                  </tr>
                </thead>
                <tbody>
                  {session.movements.map((movement) => (
                    <tr key={movement.id}>
                      <td>{dateTime.format(new Date(movement.createdAt))}</td>
                      <td>{movement.type === 'cash_in' ? 'Entrée' : 'Sortie'}</td>
                      <td>{movement.reason}</td>
                      <td>
                        {movement.type === 'cash_in' ? '+' : '−'}
                        {money.format(movement.amount)}
                      </td>
                    </tr>
                  ))}
                  {!session.movements.length ? (
                    <tr>
                      <td colSpan={4}>Aucun mouvement manuel.</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Fournisseurs</h2>
            <p className="muted">{suppliers.length} fournisseur(s) dans l’entreprise.</p>
          </div>
        </div>
        <form className="product-form" onSubmit={handleCreateSupplier}>
          <div className="form-grid">
            <label>
              Nom
              <input
                required
                maxLength={160}
                value={supplierForm.name}
                onChange={(event) =>
                  setSupplierForm((current) => ({ ...current, name: event.target.value }))
                }
              />
            </label>
            <label>
              Téléphone
              <input
                maxLength={40}
                value={supplierForm.phone}
                onChange={(event) =>
                  setSupplierForm((current) => ({ ...current, phone: event.target.value }))
                }
              />
            </label>
            <label>
              E-mail
              <input
                type="email"
                value={supplierForm.email}
                onChange={(event) =>
                  setSupplierForm((current) => ({ ...current, email: event.target.value }))
                }
              />
            </label>
          </div>
          <button type="submit" className="primary-button" disabled={saving}>
            Ajouter le fournisseur
          </button>
        </form>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Fournisseur</th>
                <th>Téléphone</th>
                <th>E-mail</th>
              </tr>
            </thead>
            <tbody>
              {suppliers.map((supplier) => (
                <tr key={supplier.id}>
                  <td>{supplier.name}</td>
                  <td>{supplier.phone ?? '—'}</td>
                  <td>{supplier.email ?? '—'}</td>
                </tr>
              ))}
              {!suppliers.length ? (
                <tr>
                  <td colSpan={3}>Aucun fournisseur enregistré.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Achats et réceptions</h2>
            <p className="muted">La réception met à jour le stock et conserve chaque mouvement.</p>
          </div>
        </div>
        <form className="product-form" onSubmit={handleCreatePurchase}>
          <div className="form-grid">
            <label>
              Fournisseur
              <select
                required
                value={supplierId}
                onChange={(event) => setSupplierId(event.target.value)}
              >
                <option value="">Sélectionner</option>
                {suppliers.map((supplier) => (
                  <option key={supplier.id} value={supplier.id}>
                    {supplier.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {purchaseLines.map((line, index) => (
            <div className="form-grid" key={index}>
              <label>
                Produit
                <select
                  required
                  value={line.productId}
                  onChange={(event) => updatePurchaseLine(index, { productId: event.target.value })}
                >
                  <option value="">Sélectionner</option>
                  {products.map((product) => (
                    <option key={product.id} value={product.id}>
                      {product.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Quantité
                <input
                  type="number"
                  min={quantityStep(unitOf(line.productId))}
                  step={quantityStep(unitOf(line.productId))}
                  required
                  value={line.quantity}
                  onChange={(event) => updatePurchaseLine(index, { quantity: event.target.value })}
                />
              </label>
              <label>
                Coût unitaire HT (TND)
                <input
                  type="number"
                  min="0.001"
                  step="0.001"
                  required
                  value={line.unitCost}
                  onChange={(event) => updatePurchaseLine(index, { unitCost: event.target.value })}
                />
              </label>
              {purchaseLines.length > 1 ? (
                <button
                  type="button"
                  className="text-button"
                  onClick={() =>
                    setPurchaseLines((current) =>
                      current.filter((_, lineIndex) => lineIndex !== index),
                    )
                  }
                >
                  Retirer
                </button>
              ) : null}
            </div>
          ))}
          <div className="form-actions">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setPurchaseLines((current) => [...current, emptyPurchaseLine()])}
            >
              Ajouter un article
            </button>
            <button
              type="submit"
              className="primary-button"
              disabled={saving || !suppliers.length || !products.length}
            >
              Créer le bon d’achat
            </button>
          </div>
        </form>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Date</th>
                <th>Fournisseur</th>
                <th>Articles</th>
                <th>Total</th>
                <th>État</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {purchases.map((purchase) => (
                <tr key={purchase.id}>
                  <td>{dateTime.format(new Date(purchase.createdAt))}</td>
                  <td>{purchase.supplier.name}</td>
                  <td>
                    {purchase.items
                      .map((item) => `${item.quantity} × ${item.productName}`)
                      .join(', ')}
                  </td>
                  <td>{money.format(purchase.totalAmount)}</td>
                  <td>
                    {purchase.status === 'received'
                      ? 'Réceptionné'
                      : purchase.status === 'draft'
                        ? 'Brouillon'
                        : 'Annulé'}
                  </td>
                  <td>
                    {purchase.status === 'draft' ? (
                      <button
                        type="button"
                        className="text-button"
                        disabled={saving}
                        onClick={() => handleReceive(purchase)}
                      >
                        Réceptionner
                      </button>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              ))}
              {!purchases.length ? (
                <tr>
                  <td colSpan={6}>Aucun achat enregistré.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel">
        <h2>Sessions précédentes</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                {activeRegisters.length > 1 ? <th>Caisse</th> : null}
                <th>Ouverture</th>
                <th>Clôture</th>
                <th>Fond initial</th>
                <th>Attendu</th>
                <th>Compté</th>
                <th>Écart</th>
              </tr>
            </thead>
            <tbody>
              {sessionHistory
                .filter((item) => item.status === 'closed')
                .map((item) => (
                  <tr key={item.id}>
                    {activeRegisters.length > 1 ? <td>{item.register?.name ?? '—'}</td> : null}
                    <td>{dateTime.format(new Date(item.openedAt))}</td>
                    <td>{item.closedAt ? dateTime.format(new Date(item.closedAt)) : '—'}</td>
                    <td>{money.format(item.openingFloat)}</td>
                    <td>{money.format(item.expectedCash)}</td>
                    <td>{item.closingCash === null ? '—' : money.format(item.closingCash)}</td>
                    <td>{item.difference === null ? '—' : money.format(item.difference)}</td>
                  </tr>
                ))}
              {!sessionHistory.some((item) => item.status === 'closed') ? (
                <tr>
                  <td colSpan={6}>Aucune session clôturée.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </BackofficeLayout>
  );
}

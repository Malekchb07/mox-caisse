import {
  PAYMENT_KIND_LABELS,
  PAYMENT_KINDS,
  PaymentKind,
  PaymentMode,
  QuickKey,
  ScaleBarcodeFormat,
} from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { BackofficeLayout } from '../components/BackofficeLayout';
import { getProducts, Product } from '../lib/api';
import {
  createPaymentMode,
  deletePromotion,
  getPaymentModes,
  getPosConfig,
  getPromotions,
  Promotion,
  PromotionInput,
  savePromotion,
  saveQuickKeys,
  saveScaleFormats,
  updatePaymentMode,
} from '../lib/pos-api';
import { errorMessage, formatTnd } from '../lib/quantity';
import { getFamilies, ProductFamily } from '../lib/stock-api';

const TABS = [
  { id: 'modes', label: 'Modes de paiement' },
  { id: 'promotions', label: 'Promotions' },
  { id: 'keys', label: 'Touches directes' },
  { id: 'scales', label: 'Balances' },
] as const;
type Tab = (typeof TABS)[number]['id'];

type TabProps = {
  token: string;
  products: Product[];
  /** Exécute une écriture et affiche son résultat ; vrai si elle a réussi. */
  run: (action: () => Promise<void>, success: string) => Promise<boolean>;
};

export function PosSettingsPage() {
  const { token } = useAuth();
  const workspace = useWorkspace();
  const allowed = workspace.user.roles.some((role) => role === 'owner' || role === 'manager');
  const [tab, setTab] = useState<Tab>('modes');
  const [products, setProducts] = useState<Product[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const run = useCallback(async (action: () => Promise<void>, success: string) => {
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
      return true;
    } catch (failure) {
      setError(errorMessage(failure, 'L’opération a échoué.'));
      return false;
    }
  }, []);

  useEffect(() => {
    if (allowed) void run(async () => setProducts(await getProducts(token)), '');
  }, [allowed, run, token]);

  if (!allowed) return <Navigate to="/" replace />;
  const shared = { token, products, run };

  return (
    <BackofficeLayout>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Caisse</p>
          <h1>Réglages de caisse</h1>
          <p className="muted">Les caisses reprennent ces réglages à leur prochaine actualisation.</p>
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
                setNotice('');
                setTab(item.id);
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {error ? <div className="notice error-notice">{error}</div> : null}
      {notice ? (
        <p role="status" className="success-message">
          {notice}
        </p>
      ) : null}
      {tab === 'modes' ? <ModesTab {...shared} /> : null}
      {tab === 'promotions' ? <PromotionsTab {...shared} /> : null}
      {tab === 'keys' ? <QuickKeysTab {...shared} /> : null}
      {tab === 'scales' ? <ScalesTab {...shared} /> : null}
    </BackofficeLayout>
  );
}

function ModesTab({ token, run }: TabProps) {
  const [modes, setModes] = useState<PaymentMode[]>([]);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<PaymentKind>('voucher');

  const load = useCallback(async () => setModes(await getPaymentModes(token)), [token]);
  useEffect(() => {
    void run(load, '');
  }, [load, run]);

  const change = (mode: PaymentMode, input: Parameters<typeof updatePaymentMode>[2]) =>
    run(async () => {
      await updatePaymentMode(token, mode.id, input);
      await load();
    }, 'Mode de paiement mis à jour.');

  const move = (index: number, offset: number) => {
    const next = [...modes];
    next.splice(index + offset, 0, ...next.splice(index, 1));
    void run(async () => {
      for (const [position, mode] of next.entries()) {
        if (mode.position !== position) await updatePaymentMode(token, mode.id, { position });
      }
      await load();
    }, 'Ordre enregistré.');
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const added = await run(async () => {
      await createPaymentMode(token, { name: name.trim(), kind });
      await load();
    }, 'Mode de paiement ajouté.');
    if (added) setName('');
  };

  return (
    <section className="panel">
      <h2>Modes de paiement proposés à la caisse</h2>
      <p className="muted">
        Seules les espèces entrent dans le tiroir et rendent la monnaie. Un mode désactivé reste
        lisible sur les anciennes ventes. « Crédit client » met la vente au compte du client choisi. « Bon d’achat » demande le code du bon.
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Nom</th>
              <th>Nature</th>
              <th>À la caisse</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {modes.map((mode, index) => (
              <tr key={mode.id}>
                <td>{mode.name}</td>
                <td className="cell-muted">{PAYMENT_KIND_LABELS[mode.kind]}</td>
                <td>{mode.isActive ? 'Oui' : 'Non'}</td>
                <td>
                  <button
                    type="button"
                    className="text-button"
                    aria-label={`Monter ${mode.name}`}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    aria-label={`Descendre ${mode.name}`}
                    disabled={index === modes.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      const next = window.prompt('Nouveau nom :', mode.name)?.trim();
                      if (next && next !== mode.name) void change(mode, { name: next });
                    }}
                  >
                    Renommer
                  </button>
                  {mode.kind === 'cash' ? null : (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void change(mode, { isActive: !mode.isActive })}
                    >
                      {mode.isActive ? 'Désactiver' : 'Activer'}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form className="product-form" onSubmit={(event) => void add(event)}>
        <div className="form-grid stock-line">
          <label>
            Nouveau mode
            <input
              required
              maxLength={40}
              placeholder="Ex. Ticket restaurant Sodexo"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label>
            Nature
            <select value={kind} onChange={(event) => setKind(event.target.value as PaymentKind)}>
              {PAYMENT_KINDS.filter((candidate) => candidate !== 'cash').map((candidate) => (
                <option key={candidate} value={candidate}>
                  {PAYMENT_KIND_LABELS[candidate]}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button type="submit" className="primary-button">
          Ajouter
        </button>
      </form>
    </section>
  );
}

/** Jour courant à Tunis, quel que soit le réglage du poste. */
const today = () => new Date(Date.now() + 3600_000).toISOString().slice(0, 10);
const emptyPromotion = (): PromotionInput => ({
  name: '',
  type: 'percent',
  value: 10,
  startDate: today(),
  endDate: today(),
  isActive: true,
  productIds: [],
  familyIds: [],
});

function promotionState(promotion: Promotion): string {
  if (!promotion.isActive) return 'Suspendue';
  if (promotion.endDate < today()) return 'Terminée';
  return promotion.startDate > today() ? 'À venir' : 'En cours';
}

function promotionEffect({ type, value }: PromotionInput): string {
  if (type === 'percent') return `−${value} %`;
  return type === 'amount' ? `−${formatTnd(value)}` : `Prix ${formatTnd(value)}`;
}

function PromotionsTab({ token, products, run }: TabProps) {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [families, setFamilies] = useState<ProductFamily[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<PromotionInput>(emptyPromotion);
  const [scope, setScope] = useState<'all' | 'families' | 'products'>('products');

  const load = useCallback(async () => {
    const [nextPromotions, nextFamilies] = await Promise.all([
      getPromotions(token),
      getFamilies(token),
    ]);
    setPromotions(nextPromotions);
    setFamilies(nextFamilies);
  }, [token]);
  useEffect(() => {
    void run(load, '');
  }, [load, run]);

  const patch = (input: Partial<PromotionInput>) =>
    setForm((current) => ({ ...current, ...input }));
  const reset = () => {
    setEditingId(null);
    setForm(emptyPromotion());
    setScope('products');
  };
  const targets = scope === 'products' ? form.productIds : form.familyIds;
  const nameOfProduct = new Map(products.map((product) => [product.id, product.name]));
  const nameOfFamily = new Map(families.map((family) => [family.id, family.name]));
  const describe = (promotion: Promotion) =>
    [
      ...promotion.familyIds.map((id) => nameOfFamily.get(id) ?? 'Famille'),
      ...promotion.productIds.map((id) => nameOfProduct.get(id) ?? 'Article'),
    ].join(', ') || 'Tous les articles';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(async () => {
      await savePromotion(token, editingId, {
        ...form,
        name: form.name.trim(),
        productIds: scope === 'products' ? form.productIds : [],
        familyIds: scope === 'families' ? form.familyIds : [],
      });
      await load();
    }, 'Promotion enregistrée.');
    if (saved) reset();
  };

  const edit = (promotion: Promotion) => {
    const { id, ...input } = promotion;
    setEditingId(id);
    setForm(input);
    setScope(
      input.productIds.length ? 'products' : input.familyIds.length ? 'families' : 'all',
    );
  };

  return (
    <>
      <section className="panel">
        <h2>{editingId ? 'Modifier la promotion' : 'Nouvelle promotion'}</h2>
        <form className="product-form" onSubmit={(event) => void submit(event)}>
          <div className="form-grid stock-line">
            <label>
              Nom
              <input
                required
                maxLength={80}
                value={form.name}
                onChange={(event) => patch({ name: event.target.value })}
              />
            </label>
            <label>
              Type
              <select
                value={form.type}
                onChange={(event) => patch({ type: event.target.value as PromotionInput['type'] })}
              >
                <option value="percent">Pourcentage de remise</option>
                <option value="amount">Montant déduit (TND)</option>
                <option value="price">Prix fixe (TND)</option>
              </select>
            </label>
            <label>
              Valeur
              <input
                type="number"
                required
                min="0.001"
                max={form.type === 'percent' ? 100 : undefined}
                step="0.001"
                value={form.value || ''}
                onChange={(event) => patch({ value: Number(event.target.value) })}
              />
            </label>
            <label>
              Du
              <input
                type="date"
                required
                value={form.startDate}
                onChange={(event) => patch({ startDate: event.target.value })}
              />
            </label>
            <label>
              Au (inclus)
              <input
                type="date"
                required
                min={form.startDate}
                value={form.endDate}
                onChange={(event) => patch({ endDate: event.target.value })}
              />
            </label>
            <label>
              Articles concernés
              <select
                value={scope}
                onChange={(event) => setScope(event.target.value as typeof scope)}
              >
                <option value="products">Des articles choisis</option>
                <option value="families">Des familles</option>
                <option value="all">Tout le magasin</option>
              </select>
            </label>
          </div>
          {scope === 'all' ? null : (
            <TargetPicker
              key={scope}
              label={scope === 'products' ? 'Ajouter un article' : 'Ajouter une famille'}
              options={
                scope === 'products'
                  ? products.map((product) => ({ id: String(product.id), name: product.name }))
                  : families
              }
              selected={targets.map(String)}
              onChange={(ids) =>
                patch(
                  scope === 'products' ? { productIds: ids.map(Number) } : { familyIds: ids },
                )
              }
            />
          )}
          <div className="modal-actions">
            {editingId ? (
              <button type="button" className="secondary-button" onClick={reset}>
                Annuler
              </button>
            ) : null}
            <button
              type="submit"
              className="primary-button"
              disabled={scope !== 'all' && targets.length === 0}
            >
              Enregistrer
            </button>
          </div>
        </form>
      </section>
      <section className="panel">
        <h2>Promotions</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Nom</th>
                <th>Effet</th>
                <th>Période</th>
                <th>Articles</th>
                <th>État</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {promotions.map((promotion) => (
                <tr key={promotion.id}>
                  <td>{promotion.name}</td>
                  <td>{promotionEffect(promotion)}</td>
                  <td>
                    {promotion.startDate} → {promotion.endDate}
                  </td>
                  <td className="cell-muted">{describe(promotion)}</td>
                  <td>{promotionState(promotion)}</td>
                  <td>
                    <button type="button" className="text-button" onClick={() => edit(promotion)}>
                      Modifier
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() =>
                        void run(async () => {
                          const { id, ...input } = promotion;
                          await savePromotion(token, id, { ...input, isActive: !input.isActive });
                          await load();
                        }, 'Promotion mise à jour.')
                      }
                    >
                      {promotion.isActive ? 'Suspendre' : 'Reprendre'}
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => {
                        if (!window.confirm(`Supprimer la promotion « ${promotion.name} » ?`)) return;
                        void run(async () => {
                          await deletePromotion(token, promotion.id);
                          if (editingId === promotion.id) reset();
                          await load();
                        }, 'Promotion supprimée.');
                      }}
                    >
                      Supprimer
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {promotions.length === 0 ? <div className="empty-state">Aucune promotion.</div> : null}
      </section>
    </>
  );
}

function TargetPicker({
  label,
  options,
  selected,
  onChange,
}: {
  label: string;
  options: Array<{ id: string; name: string }>;
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const names = new Map(options.map((option) => [option.id, option.name]));
  return (
    <>
      <div className="form-grid stock-line">
        <label>
          {label}
          <select value="" onChange={(event) => onChange([...selected, event.target.value])}>
            <option value="">Choisir…</option>
            {options
              .filter((option) => !selected.includes(option.id))
              .map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      <p>
        {selected.map((id) => (
          <button
            key={id}
            type="button"
            className="text-button"
            aria-label={`Retirer ${names.get(id) ?? id}`}
            onClick={() => onChange(selected.filter((candidate) => candidate !== id))}
          >
            {names.get(id) ?? id} ✕
          </button>
        ))}
      </p>
    </>
  );
}

const DEFAULT_KEY_COLOR = '#3569ed';

function QuickKeysTab({ token, products, run }: TabProps) {
  const [keys, setKeys] = useState<QuickKey[]>([]);
  useEffect(() => {
    void run(async () => setKeys((await getPosConfig(token)).quickKeys), '');
  }, [run, token]);

  const names = new Map(products.map((product) => [product.id, product.name]));
  const patch = (index: number, input: Partial<QuickKey>) =>
    setKeys((current) =>
      current.map((key, position) => (position === index ? { ...key, ...input } : key)),
    );

  return (
    <section className="panel">
      <h2>Touches directes</h2>
      <p className="muted">
        Les articles sans code-barres (pain, sachet, fruits…) s’ajoutent d’un seul geste, dans cet
        ordre. Réglage propre à cet établissement, 60 touches au plus.
      </p>
      {keys.map((key, index) => (
        <div className="form-grid stock-line" key={key.productId}>
          <label>
            {names.get(key.productId) ?? 'Article'}
            <input
              maxLength={30}
              placeholder="Libellé court (facultatif)"
              value={key.label ?? ''}
              onChange={(event) => patch(index, { label: event.target.value || null })}
            />
          </label>
          <label>
            Couleur
            <input
              type="color"
              value={key.color ?? DEFAULT_KEY_COLOR}
              onChange={(event) => patch(index, { color: event.target.value })}
            />
          </label>
          <div>
            <button
              type="button"
              className="text-button"
              disabled={index === 0}
              onClick={() =>
                setKeys((current) => {
                  const next = [...current];
                  next.splice(index - 1, 0, ...next.splice(index, 1));
                  return next;
                })
              }
            >
              ↑ Monter
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => setKeys((current) => current.filter((_, i) => i !== index))}
            >
              Retirer
            </button>
          </div>
        </div>
      ))}
      <div className="form-grid stock-line">
        <label>
          Ajouter un article
          <select
            value=""
            disabled={keys.length >= 60}
            onChange={(event) =>
              setKeys((current) => [
                ...current,
                { productId: Number(event.target.value), label: null, color: null },
              ])
            }
          >
            <option value="">Choisir…</option>
            {products
              .filter((product) => !keys.some((key) => key.productId === product.id))
              .map((product) => (
                <option key={product.id} value={product.id}>
                  {product.name}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="modal-actions">
        <button
          type="button"
          className="primary-button"
          onClick={() =>
            void run(async () => setKeys(await saveQuickKeys(token, keys)), 'Touches enregistrées.')
          }
        >
          Enregistrer les touches
        </button>
      </div>
    </section>
  );
}

function ScalesTab({ token, run }: TabProps) {
  const [formats, setFormats] = useState<ScaleBarcodeFormat[]>([]);
  useEffect(() => {
    void run(async () => setFormats((await getPosConfig(token)).scaleFormats), '');
  }, [run, token]);

  const patch = (index: number, input: Partial<ScaleBarcodeFormat>) =>
    setFormats((current) =>
      current.map((format, position) => (position === index ? { ...format, ...input } : format)),
    );
  const freePrefix = Array.from({ length: 10 }, (_, digit) => `2${digit}`).find(
    (prefix) => !formats.some((format) => format.prefix === prefix),
  );

  return (
    <section className="panel">
      <h2>Étiquettes de balance</h2>
      <p className="muted">
        Une balance imprime un code à 13 chiffres : préfixe, code de l’article, puis poids en
        grammes ou prix en millimes. Le code de l’article doit être le code-barres de sa fiche. La
        notice de la balance indique son format.
      </p>
      {formats.map((format, index) => (
        <div className="form-grid stock-line" key={index}>
          <label>
            Préfixe (20 à 29)
            <input
              required
              pattern="2[0-9]"
              maxLength={2}
              value={format.prefix}
              onChange={(event) => patch(index, { prefix: event.target.value })}
            />
          </label>
          <label>
            Chiffres du code article
            <select
              value={format.codeLength}
              onChange={(event) => patch(index, { codeLength: Number(event.target.value) })}
            >
              {[4, 5, 6].map((length) => (
                <option key={length} value={length}>
                  {length}
                </option>
              ))}
            </select>
          </label>
          <label>
            Valeur imprimée
            <select
              value={format.content}
              onChange={(event) =>
                patch(index, { content: event.target.value as ScaleBarcodeFormat['content'] })
              }
            >
              <option value="weight">Poids (grammes)</option>
              <option value="price">Prix (millimes)</option>
            </select>
            <small>
              Ex. {format.prefix}
              {'A'.repeat(format.codeLength)}
              {(format.content === 'weight' ? 'P' : 'V').repeat(10 - format.codeLength)}C
            </small>
          </label>
          <div>
            <button
              type="button"
              className="text-button"
              onClick={() => setFormats((current) => current.filter((_, i) => i !== index))}
            >
              Retirer
            </button>
          </div>
        </div>
      ))}
      <div className="modal-actions">
        <button
          type="button"
          className="secondary-button"
          disabled={!freePrefix}
          onClick={() =>
            freePrefix &&
            setFormats((current) => [
              ...current,
              { prefix: freePrefix, codeLength: 5, content: 'weight' },
            ])
          }
        >
          Ajouter un format
        </button>
        <button
          type="button"
          className="primary-button"
          onClick={() =>
            void run(
              async () => setFormats(await saveScaleFormats(token, formats)),
              'Formats de balance enregistrés.',
            )
          }
        >
          Enregistrer
        </button>
      </div>
    </section>
  );
}

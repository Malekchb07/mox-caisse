import { ORDER_METHOD_LABELS, OrderMethod, ShopView, zoneFee } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { getProductImageUrl } from '../lib/api';
import { getShop, placeShopOrder } from '../lib/orders-api';
import { errorMessage, formatQuantity, formatTnd, newId } from '../lib/quantity';

type ShopProduct = ShopView['products'][number];
type Cart = Record<number, number>;
const UNIT_PRICE = { piece: '', kg: ' le kilo', litre: ' le litre', metre: ' le mètre' } as const;
const stepOf = (product: ShopProduct) => (product.unit === 'piece' ? 1 : 0.25);
const round = (value: number) => Math.round(value * 1000) / 1000;

function readCart(key: string): Cart {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '{}') as Cart;
  } catch {
    return {};
  }
}

export function ShopFooter({ seller }: { seller: { name: string; taxId: string | null; address: string | null; phone: string | null } }) {
  return (
    <footer className="shop-footer">
      <strong>{seller.name}</strong>
      <span>{seller.address}</span>
      {seller.phone ? <a href={`tel:${seller.phone.replace(/[^\d+]/g, '')}`}>{seller.phone}</a> : null}
      {seller.taxId ? <span>Matricule fiscal {seller.taxId}</span> : null}
    </footer>
  );
}

export function ShopPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const cartKey = `boutique.${slug}`;
  const [shop, setShop] = useState<ShopView | null>(null);
  const [error, setError] = useState('');
  const [cart, setCart] = useState<Cart>(() => readCart(cartKey));
  const [category, setCategory] = useState('');
  const [step, setStep] = useState<'shop' | 'form' | 'check'>('shop');
  const [sending, setSending] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [orderId, setOrderId] = useState(newId);
  const [form, setForm] = useState({ name: '', phone: '', email: '', method: 'delivery' as OrderMethod, zoneId: '', address: '', note: '' });

  const load = useCallback(async () => {
    const loaded = await getShop(slug);
    setShop(loaded);
    document.title = loaded.name;
    setForm((current) => ({ ...current, method: loaded.deliveryEnabled && (current.method === 'delivery' || !loaded.pickupEnabled) ? 'delivery' : 'pickup' }));
  }, [slug]);
  useEffect(() => {
    load().catch((failure) => setError(errorMessage(failure, 'Boutique indisponible.')));
  }, [load]);
  useEffect(() => {
    localStorage.setItem(cartKey, JSON.stringify(cart));
  }, [cart, cartKey]);

  const lines = useMemo(
    () => (shop?.products ?? []).filter((product) => product.inStock && (cart[product.id] ?? 0) > 0).map((product) => ({
      product, quantity: cart[product.id]!, total: Math.round(product.price * 1000 * cart[product.id]!) / 1000,
    })),
    [cart, shop],
  );
  if (!shop) return <main className="shop-shell">{error ? <p role="alert" className="notice error-notice">{error}</p> : <p className="muted">Chargement…</p>}</main>;

  const itemsTotal = round(lines.reduce((sum, line) => sum + line.total, 0));
  const zone = form.method === 'delivery' ? shop.zones.find((row) => row.id === form.zoneId) : undefined;
  const fee = zone ? zoneFee(zone, itemsTotal) : 0;
  const total = round(itemsTotal + fee);
  const change = (product: ShopProduct, quantity: number) => {
    setError('');
    setCart((current) => ({ ...current, [product.id]: Math.max(0, round(quantity)) }));
  };
  const go = (next: typeof step) => {
    setError('');
    setStep(next);
    window.scrollTo({ top: 0 });
  };
  const toCheck = (event: FormEvent) => {
    event.preventDefault();
    go('check');
  };
  const confirm = async () => {
    setSending(true);
    setError('');
    try {
      const placed = await placeShopOrder(slug, {
        id: orderId, name: form.name, phone: form.phone, method: form.method, acceptTerms: accepted, expectedTotal: total,
        items: lines.map(({ product, quantity }) => ({ productId: product.id, quantity })),
        ...(form.email ? { email: form.email } : {}),
        ...(form.note ? { note: form.note } : {}),
        ...(form.method === 'delivery' ? { zoneId: form.zoneId, address: form.address } : {}),
      });
      localStorage.removeItem(cartKey);
      setCart({});
      setOrderId(newId());
      navigate(`/boutique/${slug}/commande/${placed.token}`);
    } catch (failure) {
      setError(errorMessage(failure, 'La commande n’est pas partie. Réessayez.'));
      // Prix ou stock changés : le récapitulatif se remet à jour.
      load().catch(() => undefined);
    } finally {
      setSending(false);
    }
  };
  const categories = [...new Set(shop.products.flatMap((product) => product.category ?? []))];
  const shown = shop.products.filter((product) => !category || product.category === category);
  const tooSmall = itemsTotal < shop.minimumOrder;
  const summary = (
    <table className="shop-summary">
      <tbody>
        {lines.map(({ product, quantity, total: amount }) => (
          <tr key={product.id}>
            <td>{product.name}<br /><small className="muted">{formatQuantity(quantity, product.unit)} × {formatTnd(product.price)}</small></td>
            <td className="number">{formatTnd(amount)}</td>
            {step === 'check' ? null : <td><button type="button" className="text-button" aria-label={`Retirer ${product.name}`} onClick={() => change(product, 0)}>Retirer</button></td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <main className="shop-shell">
      <header className="shop-header">
        <h1>{shop.name}</h1>
        {shop.intro ? <p>{shop.intro}</p> : null}
      </header>
      {error ? <p role="alert" className="notice error-notice">{error}</p> : null}

      {step === 'shop' ? (
        <>
          {categories.length > 1 ? (
            <div className="shop-categories">
              {['', ...categories].map((name) => <button key={name} type="button" aria-pressed={category === name} className={category === name ? 'selected' : ''} onClick={() => setCategory(name)}>{name || 'Tout'}</button>)}
            </div>
          ) : null}
          {shown.length === 0 ? <p className="empty-state">Aucun article pour l’instant.</p> : null}
          <div className="shop-grid">
            {shown.map((product) => {
              const quantity = cart[product.id] ?? 0;
              const image = getProductImageUrl(product.imageUrl);
              return (
                <article key={product.id} className="shop-card">
                  {image ? <img src={image} alt="" loading="lazy" /> : <div className="shop-noimage" aria-hidden="true">{product.name[0]}</div>}
                  <h2>{product.name}</h2>
                  {product.description ? <p>{product.description}</p> : null}
                  <div className="shop-price">
                    <strong>{formatTnd(product.price)}</strong>{UNIT_PRICE[product.unit]}
                    {product.listPrice ? <><s>{formatTnd(product.listPrice)}</s><small>Jusqu’au {new Date(product.priceUntil!).toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis' })}</small></> : null}
                  </div>
                  {!product.inStock ? <span className="muted">Épuisé</span> : quantity > 0 ? (
                    <div className="shop-quantity">
                      <button type="button" aria-label={`Moins de ${product.name}`} onClick={() => change(product, quantity - stepOf(product))}>−</button>
                      <span>{formatQuantity(quantity, product.unit)}</span>
                      <button type="button" aria-label={`Plus de ${product.name}`} onClick={() => change(product, quantity + stepOf(product))}>+</button>
                    </div>
                  ) : <button type="button" className="secondary-button" aria-label={`Ajouter ${product.name}`} onClick={() => change(product, 1)}>Ajouter</button>}
                </article>
              );
            })}
          </div>
          <details className="shop-terms"><summary>Livraison, retours et conditions de vente</summary>
            {shop.deliveryEnabled ? <ul>{shop.zones.map((row) => <li key={row.id}>{row.name} : {formatTnd(row.fee)}, {row.delay}{row.freeFrom === null ? '' : `, offerte dès ${formatTnd(row.freeFrom)}`}</li>)}</ul> : null}
            <p>{shop.terms}</p>
          </details>
          {lines.length > 0 ? (
            <div className="shop-bar">
              <span>{lines.length} article(s) · <strong>{formatTnd(itemsTotal)}</strong>{tooSmall ? <small> (minimum {formatTnd(shop.minimumOrder)})</small> : null}</span>
              <button type="button" className="primary-button" disabled={tooSmall} onClick={() => go('form')}>Commander</button>
            </div>
          ) : null}
        </>
      ) : null}

      {step === 'form' ? (
        <form className="panel" onSubmit={toCheck}>
          <h2>Votre commande</h2>
          {summary}
          <div className="form-grid">
            <label>Votre nom<input required maxLength={120} autoComplete="name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
            <label>Téléphone<input required type="tel" maxLength={30} autoComplete="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /><small>Le magasin vous appelle sur ce numéro.</small></label>
            <label>E-mail (facultatif)<input type="email" maxLength={160} autoComplete="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
            <label>Remise
              <select value={form.method} onChange={(event) => setForm({ ...form, method: event.target.value as OrderMethod })}>
                {shop.deliveryEnabled ? <option value="delivery">{ORDER_METHOD_LABELS.delivery}</option> : null}
                {shop.pickupEnabled ? <option value="pickup">{ORDER_METHOD_LABELS.pickup}</option> : null}
              </select>
              {form.method === 'pickup' ? <small>{shop.pickupAddress}</small> : null}
            </label>
            {form.method === 'delivery' ? (
              <>
                <label>Zone
                  <select required value={form.zoneId} onChange={(event) => setForm({ ...form, zoneId: event.target.value })}>
                    <option value="">Sélectionner</option>
                    {shop.zones.map((row) => <option key={row.id} value={row.id}>{row.name} · {formatTnd(zoneFee(row, itemsTotal))} · {row.delay}</option>)}
                  </select>
                </label>
                <label>Adresse<input required maxLength={300} autoComplete="street-address" value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} /></label>
              </>
            ) : null}
            <label>Remarque (facultatif)<input maxLength={500} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></label>
          </div>
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={() => go('shop')}>Revenir aux articles</button>
            <button type="submit" className="primary-button" disabled={lines.length === 0 || tooSmall}>Vérifier ma commande</button>
          </div>
        </form>
      ) : null}

      {step === 'check' ? (
        <section className="panel">
          <h2>Vérifiez avant de confirmer</h2>
          {summary}
          <dl className="shop-total">
            <div><dt>Articles</dt><dd>{formatTnd(itemsTotal)}</dd></div>
            {zone ? <div><dt>Livraison, {zone.name}, {zone.delay}</dt><dd>{fee === 0 ? 'Offerte' : formatTnd(fee)}</dd></div> : null}
            <div><dt><strong>Total TTC, à payer {form.method === 'delivery' ? 'à la livraison' : 'au retrait'}</strong></dt><dd><strong>{formatTnd(total)}</strong></dd></div>
          </dl>
          <p>{form.name}, {form.phone}<br />{form.method === 'delivery' ? form.address : `Retrait : ${shop.pickupAddress ?? shop.name}`}{form.note ? <><br />« {form.note} »</> : null}</p>
          <details className="shop-terms" open><summary>Conditions de vente</summary><p>{shop.terms}</p></details>
          <label className="purchase-check"><input type="checkbox" checked={accepted} onChange={(event) => setAccepted(event.target.checked)} /> J’ai lu et j’accepte les conditions de vente</label>
          <div className="modal-actions">
            <button type="button" className="secondary-button" onClick={() => go('form')}>Modifier</button>
            <button type="button" className="primary-button" disabled={!accepted || sending || lines.length === 0} onClick={() => void confirm()}>Confirmer et commander</button>
          </div>
        </section>
      ) : null}
      <ShopFooter seller={shop} />
    </main>
  );
}

import { DeliveryZone, Driver, TUNISIAN_VAT_RATES, Vehicle } from '@caisse/types';
import { FormEvent, ReactNode, useState } from 'react';

import { Draft, saveDriver, saveStoreSettings, saveVehicle, saveZone } from '../../lib/orders-api';
import { formatTnd } from '../../lib/quantity';
import type { Shared } from './shared';

/** Proposition à relire : rétractation et délais de la loi 2000-83, articles 30 à 35. */
const SUGGESTED_TERMS = `Prix : en dinars, toutes taxes comprises, valables le jour de la commande dans la limite du stock. Les frais de livraison sont affichés avant de commander.

Commande : vous vérifiez le récapitulatif, puis vous confirmez. La vente est conclue quand nous acceptons la commande ; vous pouvez la suivre à tout moment.

Paiement : à la livraison ou au retrait.

Livraison : dans le délai indiqué pour votre zone. Si un article manque, nous vous prévenons au moins 24 heures avant la livraison prévue et rien ne vous est demandé pour cet article.

Rétractation : vous pouvez changer d’avis dans les 10 jours ouvrables qui suivent la réception, en nous appelant. Le retour est à votre charge. Vous êtes remboursé dans les 10 jours ouvrables qui suivent le retour. Les produits personnalisés ou périssables ne sont pas repris, sauf défaut.

Article non conforme ou livré en retard : vous pouvez le rendre dans les 10 jours ouvrables qui suivent la livraison. Nous vous remboursons le prix et les frais.

Garantie et service après-vente : à compléter.`;

function Rows<T extends { id: string; isActive: boolean }>(props: {
  title: string;
  hint: string;
  rows: T[];
  label: (row: T) => string;
  blank: Draft<T>;
  saving: boolean;
  onSave: (row: Draft<T>) => Promise<boolean>;
  fields: (row: Draft<T>, set: (change: Partial<T>) => void) => ReactNode;
}) {
  const [draft, setDraft] = useState<Draft<T> | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (draft && (await props.onSave(draft))) setDraft(null);
  };
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div><h2>{props.title}</h2><p className="muted">{props.hint}</p></div>
        <button type="button" className="secondary-button" onClick={() => setDraft(draft ? null : props.blank)}>{draft ? 'Fermer' : 'Ajouter'}</button>
      </div>
      {draft ? (
        <form className="form-grid" onSubmit={(event) => void submit(event)}>
          {props.fields(draft, (change) => setDraft({ ...draft, ...change }))}
          <label className="purchase-check"><input type="checkbox" checked={draft.isActive} onChange={(event) => setDraft({ ...draft, isActive: event.target.checked })} /> Utilisable</label>
          <div className="report-actions"><button type="submit" className="primary-button" disabled={props.saving}>Enregistrer</button></div>
        </form>
      ) : null}
      {props.rows.length === 0 ? <p className="empty-state">Rien pour l’instant.</p> : (
        <ul className="order-events">
          {props.rows.map((row) => (
            <li key={row.id} className={row.isActive ? '' : 'muted'}>
              {props.label(row)}{row.isActive ? '' : ' (arrêté)'} <button type="button" className="text-button" onClick={() => setDraft(row)}>Modifier</button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function StoreTab(props: Shared) {
  const { token, run, saving, setup } = props;
  const [form, setForm] = useState({
    ...setup.settings,
    slug: setup.settings.slug ?? '',
    branchId: setup.settings.branchId ?? (setup.branches.length === 1 ? setup.branches[0]!.id : ''),
    minimumOrder: String(setup.settings.minimumOrder),
  });
  const link = setup.settings.isActive && setup.settings.slug ? `${window.location.origin}/boutique/${setup.settings.slug}` : null;
  const local = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(
      () => saveStoreSettings(token, { ...form, slug: form.slug || null, branchId: form.branchId || null, minimumOrder: Number(form.minimumOrder || 0) }),
      'Réglages enregistrés.',
    );
    if (saved) props.reloadSetup();
  };
  const store = async (action: () => Promise<void>) => {
    const done = await run(async () => { await action(); return true; }, 'Enregistré.');
    if (done) props.reloadSetup();
    return done === true;
  };
  const check = (key: 'isActive' | 'pickupEnabled' | 'deliveryEnabled', label: string) => (
    <label className="purchase-check"><input type="checkbox" checked={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.checked })} /> {label}</label>
  );
  return (
    <>
      <form className="panel" onSubmit={(event) => void submit(event)}>
        <h2>Boutique en ligne</h2>
        {link ? <p>Ouverte : <a href={link} target="_blank" rel="noopener noreferrer">{link}</a>{local ? <><br /><small className="muted">Cette adresse ne marche que sur le réseau du magasin. Pour vos clients, utilisez la version en ligne de l’application.</small></> : null}</p> : <p className="muted">Fermée. Les commandes prises par téléphone fonctionnent sans elle.</p>}
        {check('isActive', 'Ouvrir la boutique au public')}
        <div className="form-grid">
          <label>Adresse<input maxLength={40} pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="epicerie-centrale" value={form.slug} onChange={(event) => setForm({ ...form, slug: event.target.value.toLowerCase() })} /><small>{window.location.origin}/boutique/{form.slug || '…'}</small></label>
          <label>Établissement qui prépare
            <select value={form.branchId} onChange={(event) => setForm({ ...form, branchId: event.target.value })}>
              <option value="">Sélectionner</option>
              {setup.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
            </select>
          </label>
          <label>Commande minimale (TND)<input type="number" min="0" step="0.001" value={form.minimumOrder} onChange={(event) => setForm({ ...form, minimumOrder: event.target.value })} /><small>Hors livraison.</small></label>
          <label>TVA des frais de livraison
            <select value={form.deliveryTaxRate} onChange={(event) => setForm({ ...form, deliveryTaxRate: Number(event.target.value) })}>
              {TUNISIAN_VAT_RATES.map((rate) => <option key={rate} value={rate}>{rate} %</option>)}
            </select>
            <small>À confirmer avec votre expert-comptable.</small>
          </label>
        </div>
        {check('pickupEnabled', 'Retrait au magasin')}
        {check('deliveryEnabled', 'Livraison')}
        <label className="order-text">Présentation<textarea rows={2} maxLength={500} value={form.intro} onChange={(event) => setForm({ ...form, intro: event.target.value })} /></label>
        <label className="order-text">Conditions de vente, lues et acceptées avant de commander<textarea rows={10} maxLength={6000} value={form.terms} onChange={(event) => setForm({ ...form, terms: event.target.value })} /></label>
        {form.terms.trim() ? null : <button type="button" className="text-button" onClick={() => setForm({ ...form, terms: SUGGESTED_TERMS })}>Proposer un texte à relire</button>}
        <p className="muted">Affichés aux clients : {setup.seller.name}, {setup.seller.address ?? 'adresse manquante'}, {setup.seller.phone ?? 'téléphone manquant'}. Ils se changent dans « Conformité fiscale ».</p>
        <div className="modal-actions"><button type="submit" className="primary-button" disabled={saving}>Enregistrer</button></div>
      </form>
      <Rows<DeliveryZone>
        title="Zones de livraison" hint="Frais et délai affichés au client avant de commander." rows={setup.zones} saving={saving}
        label={(row) => `${row.name} : ${formatTnd(row.fee)}, ${row.delay}${row.freeFrom === null ? '' : `, offerte dès ${formatTnd(row.freeFrom)}`}`}
        blank={{ name: '', fee: 7, freeFrom: null, delay: '24 à 48 heures', isActive: true }}
        onSave={(row) => store(() => saveZone(token, row))}
        fields={(row, set) => (
          <>
            <label>Nom<input required maxLength={80} placeholder="Grand Tunis" value={row.name} onChange={(event) => set({ name: event.target.value })} /></label>
            <label>Frais TTC (TND)<input required type="number" min="0" step="0.001" value={row.fee} onChange={(event) => set({ fee: Number(event.target.value) })} /></label>
            <label>Offerte dès (TND)<input type="number" min="0.001" step="0.001" value={row.freeFrom ?? ''} onChange={(event) => set({ freeFrom: event.target.value ? Number(event.target.value) : null })} /><small>Vide : jamais offerte.</small></label>
            <label>Délai<input required maxLength={80} value={row.delay} onChange={(event) => set({ delay: event.target.value })} /></label>
          </>
        )}
      />
      <Rows<Driver>
        title="Chauffeurs" hint="Ils partent avec une feuille de route imprimée." rows={setup.drivers} saving={saving}
        label={(row) => `${row.name}${row.phone ? `, ${row.phone}` : ''}`}
        blank={{ name: '', phone: null, isActive: true }}
        onSave={(row) => store(() => saveDriver(token, row))}
        fields={(row, set) => (
          <>
            <label>Nom<input required maxLength={80} value={row.name} onChange={(event) => set({ name: event.target.value })} /></label>
            <label>Téléphone<input maxLength={30} value={row.phone ?? ''} onChange={(event) => set({ phone: event.target.value || null })} /></label>
          </>
        )}
      />
      <Rows<Vehicle>
        title="Véhicules" hint="Facultatif." rows={setup.vehicles} saving={saving}
        label={(row) => `${row.name}, ${row.registration}`}
        blank={{ name: '', registration: '', isActive: true }}
        onSave={(row) => store(() => saveVehicle(token, row))}
        fields={(row, set) => (
          <>
            <label>Nom<input required maxLength={80} placeholder="Kangoo blanc" value={row.name} onChange={(event) => set({ name: event.target.value })} /></label>
            <label>Immatriculation<input required maxLength={30} placeholder="200 TU 1234" value={row.registration} onChange={(event) => set({ registration: event.target.value })} /></label>
          </>
        )}
      />
    </>
  );
}

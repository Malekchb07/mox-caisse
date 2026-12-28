import { CustomerLoyaltyDetail, LOYALTY_ENTRY_LABELS, LoyaltyMember } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { dayLabel } from '../../lib/days';
import {
  addLoyaltyCard,
  adjustPoints,
  convertPoints,
  getCustomerLoyalty,
  getLoyaltyMembers,
  removeLoyaltyCard,
} from '../../lib/loyalty-api';
import { formatTnd, newId } from '../../lib/quantity';
import { PrintCode } from '../PrintCode';
import { CustomerSelect } from '../selling/shared';
import { dateOf, Shared, SubscriptionTable, VoucherTable } from './shared';

export function MembersTab(props: Shared) {
  const { token, fail } = props;
  const [members, setMembers] = useState<LoyaltyMember[] | null>(null);
  const [search, setSearch] = useState('');
  const [customerId, setCustomerId] = useState<number | null>(null);
  useEffect(() => {
    if (customerId === null) getLoyaltyMembers(token).then(setMembers, fail);
  }, [customerId, fail, token]);

  if (customerId !== null) {
    return <MemberDetail {...props} customerId={customerId} onClose={() => setCustomerId(null)} />;
  }
  if (!members) return <p className="muted">Chargement…</p>;
  const needle = search.trim().toLocaleLowerCase('fr');
  const shown = members.filter((member) =>
    `${member.customer.name} ${member.customer.phone ?? ''} ${member.cards.join(' ')}`.toLocaleLowerCase('fr').includes(needle),
  );
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>Clients fidèles</h2>
          <p className="muted">
            {props.program.isActive
              ? `1 point pour ${formatTnd(props.program.amountPerPoint)} d’achat. ${props.program.pointsPerVoucher} points donnent un bon de ${formatTnd(props.program.voucherValue)}.`
              : 'Le programme de points est arrêté : les achats ne rapportent rien. Il se règle dans l’onglet « Réglages ».'}
          </p>
        </div>
      </div>
      <div className="form-grid">
        <label>Rechercher<input value={search} placeholder="Nom, téléphone ou carte" onChange={(event) => setSearch(event.target.value)} /></label>
        <label>
          Ouvrir la fiche d’un client
          <CustomerSelect customers={props.customers} value="" all="Choisir" onChange={(id) => (id === '' ? undefined : setCustomerId(id))} />
        </label>
      </div>
      {shown.length === 0 ? (
        <p className="empty-state">Aucun client avec une carte, des points ou un bon.</p>
      ) : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Client</th><th>Carte</th><th className="number">Points</th><th className="number">Bons à dépenser</th><th>Actions</th></tr></thead>
            <tbody>
              {shown.map((member) => (
                <tr key={member.customer.id}>
                  <td>{member.customer.name}{member.customer.phone ? <><br /><small className="muted">{member.customer.phone}</small></> : null}</td>
                  <td>{member.cards.join(', ') || '—'}</td>
                  <td className="number">{member.points}</td>
                  <td className="number">{formatTnd(member.vouchers)}</td>
                  <td><button type="button" className="text-button" onClick={() => setCustomerId(member.customer.id)}>Ouvrir</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function MemberDetail(props: Shared & { customerId: number; onClose: () => void }) {
  const { token, customerId, canEdit, run, fail, saving } = props;
  const [view, setView] = useState<CustomerLoyaltyDetail | null>(null);
  const [card, setCard] = useState('');
  const [adjustment, setAdjustment] = useState({ id: newId(), points: '', note: '' });
  const load = useCallback(() => {
    getCustomerLoyalty(token, customerId).then(setView, fail);
  }, [customerId, fail, token]);
  useEffect(load, [load]);
  if (!view) return <p className="muted">Chargement…</p>;

  const possible = view.program.isActive ? Math.floor(Math.max(0, view.points) / view.program.pointsPerVoucher) : 0;
  const act = async (action: () => Promise<unknown>, success: string) => {
    const done = await run(async () => { await action(); return true; }, success);
    if (done) load();
    return done;
  };
  const addCard = async (number?: string) => {
    if (await act(() => addLoyaltyCard(token, customerId, number), 'Carte associée.')) setCard('');
  };
  const adjust = async (event: FormEvent) => {
    event.preventDefault();
    const { id, points, note } = adjustment;
    if (await act(() => adjustPoints(token, customerId, { id, points: Number(points), note }), 'Points corrigés.')) {
      setAdjustment({ id: newId(), points: '', note: '' });
    }
  };
  return (
    <>
      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>{view.customer.name}</h2>
            <p className="muted">
              {view.points} points
              {view.nextExpiry ? `, dont ${view.nextExpiry.points} jusqu’au ${dayLabel(view.nextExpiry.day)}` : ''}.
            </p>
          </div>
          <div className="report-actions">
            {canEdit && possible > 0 ? (
              <button type="button" className="primary-button" disabled={saving} onClick={() => void act(() => convertPoints(token, customerId, { id: newId(), count: 1 }), 'Bon créé.')}>
                Échanger {view.program.pointsPerVoucher} points contre {formatTnd(view.program.voucherValue)}
              </button>
            ) : null}
            <button type="button" className="secondary-button" onClick={props.onClose}>Fermer</button>
          </div>
        </div>
        <h3>Cartes</h3>
        {view.cards.length === 0 ? <p className="muted">Aucune carte.</p> : null}
        {view.cards.map((number) => (
          <p key={number}>
            {number}{' '}
            <PrintCode title="Carte de fidélité" lines={[props.shop, view.customer.name]} code={number} />
            {canEdit ? (
              <button type="button" className="text-button" disabled={saving} onClick={() => {
                if (window.confirm('Retirer cette carte ? Les points restent au client.')) void act(() => removeLoyaltyCard(token, customerId, number), 'Carte retirée.');
              }}>Retirer</button>
            ) : null}
          </p>
        ))}
        {canEdit ? (
          <form className="form-grid" onSubmit={(event) => { event.preventDefault(); void addCard(card.trim()); }}>
            <label>Numéro d’une carte existante<input required minLength={4} maxLength={40} value={card} placeholder="Scannez ou saisissez" onChange={(event) => setCard(event.target.value)} /></label>
            <div className="report-actions">
              <button type="submit" className="secondary-button" disabled={saving}>Associer</button>
              <button type="button" className="secondary-button" disabled={saving} onClick={() => void addCard()}>Créer un numéro</button>
            </div>
          </form>
        ) : null}
      </section>
      <section className="panel">
        <h2>Bons</h2>
        <VoucherTable {...props} vouchers={view.vouchers} onChange={load} />
      </section>
      <section className="panel">
        <h2>Abonnements</h2>
        <SubscriptionTable {...props} subscriptions={view.subscriptions} onChange={load} />
      </section>
      <section className="panel">
        <h2>Historique des points</h2>
        {canEdit ? (
          <form className="form-grid" onSubmit={(event) => void adjust(event)}>
            <label>Points à ajouter ou à retirer<input required type="number" step="1" placeholder="Ex. 20 ou -20" value={adjustment.points} onChange={(event) => setAdjustment({ ...adjustment, points: event.target.value })} /></label>
            <label>Motif<input required maxLength={200} value={adjustment.note} onChange={(event) => setAdjustment({ ...adjustment, note: event.target.value })} /></label>
            <div className="report-actions"><button type="submit" className="secondary-button" disabled={saving}>Corriger</button></div>
          </form>
        ) : null}
        {view.entries.length === 0 ? (
          <p className="empty-state">Aucun mouvement.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <thead><tr><th>Date</th><th>Opération</th><th className="number">Points</th><th>Valables jusqu’au</th></tr></thead>
              <tbody>
                {view.entries.map((entry) => (
                  <tr key={entry.id}>
                    <td>{dateOf(entry.createdAt)}</td>
                    <td>{LOYALTY_ENTRY_LABELS[entry.kind]}{entry.note ? ` : ${entry.note}` : ''}</td>
                    <td className="number">{entry.points > 0 ? `+${entry.points}` : entry.points}</td>
                    <td>{entry.points <= 0 ? '—' : entry.expiresDay ? dayLabel(entry.expiresDay) : 'Sans fin'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

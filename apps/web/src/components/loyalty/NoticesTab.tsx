import type { LoyaltyNotice } from '@caisse/types';
import { useCallback, useEffect, useState } from 'react';

import { getLoyaltyNotices, markNotified } from '../../lib/loyalty-api';
import type { Shared } from './shared';

/** Numéro international ; huit chiffres : un numéro tunisien. */
const international = (phone: string) => {
  const digits = phone.replace(/\D/g, '').replace(/^00/, '');
  return digits.length === 8 ? `216${digits}` : digits;
};

export function NoticesTab(props: Shared) {
  const { token, fail } = props;
  const [list, setList] = useState<{ notices: LoyaltyNotice[]; withoutConsent: number } | null>(null);
  const load = useCallback(() => {
    getLoyaltyNotices(token).then(setList, fail);
  }, [fail, token]);
  useEffect(load, [load]);
  if (!list) return <p className="muted">Chargement…</p>;
  const done = async (key: string) => {
    if (await props.run(async () => { await markNotified(token, key); return true; }, 'Client marqué comme prévenu.')) load();
  };
  return (
    <section className="panel">
      <h2>Clients à prévenir</h2>
      <p className="muted">
        Bons et points qui finissent dans 15 jours, abonnements dans 7 jours, et bons à portée. Rien ne part tout seul :
        ouvrez le message dans votre téléphone ou WhatsApp, puis envoyez-le.
      </p>
      {list.withoutConsent > 0 ? (
        <p className="muted">{list.withoutConsent} client(s) concerné(s) n’ont pas donné leur accord : cochez-le dans leur fiche, page « Clients & factures ».</p>
      ) : null}
      {list.notices.length === 0 ? <p className="empty-state">Personne à prévenir.</p> : (
        <div className="table-scroll">
          <table>
            <thead><tr><th>Client</th><th>Message</th><th>Actions</th></tr></thead>
            <tbody>
              {list.notices.map((notice) => {
                const phone = notice.customer.phone ? international(notice.customer.phone) : null;
                const text = encodeURIComponent(notice.message);
                return (
                  <tr key={notice.key}>
                    <td>{notice.customer.name}<br /><small className="muted">{notice.customer.phone ?? 'Sans téléphone'}</small></td>
                    <td className="purchase-text">{notice.message}</td>
                    <td>
                      {phone ? (
                        <>
                          <a className="text-button" href={`https://wa.me/${phone}?text=${text}`} target="_blank" rel="noopener noreferrer">WhatsApp</a>
                          <a className="text-button" href={`sms:+${phone}?body=${text}`}>SMS</a>
                        </>
                      ) : null}
                      <button type="button" className="text-button" disabled={props.saving} onClick={() => void done(notice.key)}>Prévenu</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

import type { CatalogRow } from '@caisse/types';
import { useCallback, useEffect, useState } from 'react';

import { describeProduct, getCatalog, publishProducts } from '../../lib/orders-api';
import { formatTnd } from '../../lib/quantity';
import type { Shared } from './shared';

export function CatalogTab(props: Shared) {
  const { token, fail, run, saving } = props;
  const [rows, setRows] = useState<CatalogRow[] | null>(null);
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
  const load = useCallback(() => {
    getCatalog(token).then(setRows, fail);
  }, [fail, token]);
  useEffect(load, [load]);
  if (!rows) return <p className="muted">Chargement…</p>;
  const wanted = search.trim().toLocaleLowerCase('fr');
  const shown = rows.filter((row) => !wanted || `${row.name} ${row.category ?? ''}`.toLocaleLowerCase('fr').includes(wanted));
  const publish = async (ids: number[], isOnline: boolean) => {
    const done = await run(async () => { await publishProducts(token, ids, isOnline); return true; }, isOnline ? 'En vente dans la boutique.' : 'Retiré de la boutique.');
    if (done) load();
  };
  const describe = async () => {
    if (!editing) return;
    const done = await run(async () => { await describeProduct(token, editing.id, editing.text.trim() || null); return true; }, 'Description enregistrée.');
    if (done) {
      setEditing(null);
      load();
    }
  };
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>Articles en ligne</h2>
          <p className="muted">{rows.filter((row) => row.isOnline).length} article(s) dans la boutique. Le prix, la promotion, la photo et le stock sont ceux du magasin.</p>
        </div>
        <div>
          <button type="button" className="text-button" disabled={saving || shown.length === 0} onClick={() => void publish(shown.map((row) => row.id), true)}>Tout publier</button>
          <button type="button" className="text-button" disabled={saving || shown.length === 0} onClick={() => void publish(shown.map((row) => row.id), false)}>Tout retirer</button>
        </div>
      </div>
      <div className="form-grid"><label>Rechercher<input value={search} placeholder="Nom ou famille" onChange={(event) => setSearch(event.target.value)} /><small>« Tout publier » porte sur la liste affichée.</small></label></div>
      <div className="table-scroll">
        <table>
          <thead><tr><th>En ligne</th><th>Article</th><th className="number">Prix TTC</th><th>Description pour le client</th></tr></thead>
          <tbody>
            {shown.map((row) => (
              <tr key={row.id}>
                <td><input type="checkbox" aria-label={`En ligne : ${row.name}`} disabled={saving} checked={row.isOnline} onChange={(event) => void publish([row.id], event.target.checked)} /></td>
                <td>{row.name}<br /><small className="muted">{row.category ?? 'Sans famille'}{row.imageUrl ? '' : ' · sans photo'}</small></td>
                <td className="number">{formatTnd(row.price)}</td>
                <td className="purchase-text">
                  {editing?.id === row.id ? (
                    <>
                      <textarea aria-label={`Description : ${row.name}`} rows={3} maxLength={1000} value={editing.text} onChange={(event) => setEditing({ id: row.id, text: event.target.value })} />
                      <button type="button" className="text-button" disabled={saving} onClick={() => void describe()}>Enregistrer</button>
                      <button type="button" className="text-button" onClick={() => setEditing(null)}>Fermer</button>
                    </>
                  ) : (
                    <>{row.onlineDescription ?? ''} <button type="button" className="text-button" onClick={() => setEditing({ id: row.id, text: row.onlineDescription ?? '' })}>{row.onlineDescription ? 'Modifier' : 'Décrire'}</button></>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

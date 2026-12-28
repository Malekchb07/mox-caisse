import { API_KEY_PRESETS, API_SCOPE_NAMES, API_SCOPES, ApiKeyView, ApiScope, NewApiKey } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { createApiKey, getApiKeys, publicAddress, revokeApiKey } from '../../lib/connections-api';
import { tunisDay } from '../../lib/days';
import { momentOf, Shared } from '../exploitation/shared';
import { SecretOnce } from './SecretOnce';

const EMPTY = { name: '', scopes: [] as ApiScope[], lastDay: '' };

export function ApiKeysTab({ token, run, saving, fail }: Shared) {
  const [keys, setKeys] = useState<ApiKeyView[] | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [created, setCreated] = useState<NewApiKey | null>(null);
  const [now] = useState(() => Date.now());
  const reload = useCallback(() => { getApiKeys(token).then(setKeys, fail); }, [fail, token]);
  useEffect(reload, [reload]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const key = await run(
      () => createApiKey(token, { name: form.name, scopes: form.scopes, ...(form.lastDay ? { lastDay: form.lastDay } : {}) }),
      'Clé créée. Copiez-la maintenant.',
    );
    if (!key) return;
    setCreated(key);
    setForm(EMPTY);
    reload();
  };
  const revoke = async (key: ApiKeyView) => {
    if (!window.confirm(`Retirer la clé « ${key.name} » ? L’outil qui s’en sert perd l’accès tout de suite.`)) return;
    await run(() => revokeApiKey(token, key.id), 'Clé retirée.');
    if (created?.id === key.id) setCreated(null);
    reload();
  };
  const stateOf = (key: ApiKeyView) => {
    if (key.revokedAt) return `Retirée le ${momentOf(key.revokedAt)}`;
    if (key.expiresAt && Date.parse(key.expiresAt) <= now) return 'Expirée';
    return key.lastUsedAt ? `Dernier appel : ${momentOf(key.lastUsedAt)}` : 'Jamais utilisée';
  };
  const toggle = (scope: ApiScope) =>
    setForm({ ...form, scopes: form.scopes.includes(scope) ? form.scopes.filter((name) => name !== scope) : [...form.scopes, scope] });

  return (
    <>
      {created ? (
        <SecretOnce key={created.id} title={`Clé « ${created.name} »`} value={created.key} onClose={() => setCreated(null)}>
          Collez-la dans l’outil. Elle ne s’affichera plus : si vous la perdez, retirez-la et créez-en une autre. Ne l’envoyez pas par message.
        </SecretOnce>
      ) : null}
      <form className="panel" onSubmit={(event) => void submit(event)}>
        <h2>Donner un accès à un outil</h2>
        <p className="muted">Une clé par outil : vous pourrez la retirer sans gêner les autres. Elle vaut pour l’établissement ouvert en ce moment.</p>
        <div className="preset-actions">
          {API_KEY_PRESETS.map((preset) => (
            <button key={preset.name} type="button" className="secondary-button" onClick={() => setForm({ ...form, name: form.name || preset.name, scopes: preset.scopes })}>
              Pour {preset.name === 'Claude' ? 'Claude' : 'une marketplace'}
            </button>
          ))}
        </div>
        <div className="form-grid">
          <label>Nom de l’outil<input required maxLength={60} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label>Dernier jour (facultatif)<input type="date" min={tunisDay()} value={form.lastDay} onChange={(event) => setForm({ ...form, lastDay: event.target.value })} /></label>
        </div>
        <fieldset className="scope-list">
          <legend>Ce que l’outil peut faire</legend>
          {API_SCOPE_NAMES.map((scope) => (
            <label key={scope} className="purchase-check"><input type="checkbox" checked={form.scopes.includes(scope)} onChange={() => toggle(scope)} /> {API_SCOPES[scope]}</label>
          ))}
        </fieldset>
        {form.scopes.includes('customers:read') ? <p className="muted">Vos clients doivent savoir que leurs coordonnées vont à cet outil. La loi tunisienne encadre leur envoi à l’étranger.</p> : null}
        <div className="modal-actions"><button type="submit" className="primary-button" disabled={saving || form.scopes.length === 0}>Créer la clé</button></div>
      </form>

      <section className="panel">
        <h2>Clés</h2>
        {!keys ? <p className="muted">Chargement…</p> : keys.length === 0 ? <p className="empty-state">Aucune clé pour l’instant.</p> : (
          <div className="table-scroll">
            <table className="report-table activity-table">
              <thead><tr><th>Outil</th><th>Droits</th><th>Créée</th><th>État</th><th /></tr></thead>
              <tbody>
                {keys.map((key) => (
                  <tr key={key.id}>
                    <td><strong>{key.name}</strong><div className="muted">{key.prefix}…</div><div className="muted">{key.branchName}</div></td>
                    <td className="activity-details">{key.scopes.map((scope) => API_SCOPES[scope]).join(', ')}</td>
                    <td>{momentOf(key.createdAt)}<div className="muted">{key.createdByName}</div></td>
                    <td className="activity-details">{stateOf(key)}{key.expiresAt && !key.revokedAt && Date.parse(key.expiresAt) > now ? <div className="muted">Expire le {momentOf(key.expiresAt)}</div> : null}</td>
                    <td>{key.revokedAt ? null : <button type="button" className="text-button" disabled={saving} onClick={() => void revoke(key)}>Retirer</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <h2>Où brancher l’outil</h2>
        <div className="form-grid">
          <label className="wide">Adresse de l’API<input readOnly value={publicAddress('/v1')} onFocus={(event) => event.target.select()} /><small>Pour une marketplace, un site ou un tableur. L’outil envoie la clé dans l’en-tête « Authorization: Bearer … » ou « X-Api-Key ». Cette adresse, ouverte avec la clé, donne la liste des demandes possibles.</small></label>
          <label className="wide">Adresse pour Claude<input readOnly value={publicAddress('/mcp')} onFocus={(event) => event.target.select()} /><small>Dans Claude : Paramètres, Connecteurs, Ajouter un connecteur personnalisé. Mettez dans les en-têtes : Authorization, puis « Bearer » suivi d’un espace et de la clé.</small></label>
        </div>
        <p className="muted">Un outil sur Internet n’atteint que la version en ligne de la caisse, pas celle installée sur un PC du magasin.</p>
      </section>
    </>
  );
}

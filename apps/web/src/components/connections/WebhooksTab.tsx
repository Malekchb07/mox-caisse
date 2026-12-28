import { MESSAGE_STATUS_LABELS, NewWebhook, TOOL_KEY_HEADERS, ToolKeyHeader, WEBHOOK_EVENT_NAMES, WEBHOOK_EVENTS, WebhookDeliveryView, WebhookEvent, WebhookView } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { createWebhook, getDeliveries, getWebhooks, removeWebhook, renewWebhookSecret, retryDelivery, testWebhook, updateWebhook } from '../../lib/connections-api';
import { momentOf, Shared } from '../exploitation/shared';
import { SecretOnce } from './SecretOnce';

const HEADER_LABELS: Record<ToolKeyHeader, string> = { Authorization: 'Authorization: Bearer (le plus courant)', 'X-Api-Key': 'X-Api-Key' };
const EMPTY = { name: '', targetUrl: '', events: [...WEBHOOK_EVENT_NAMES] as WebhookEvent[], keyHeader: 'Authorization' as ToolKeyHeader, isActive: true };

type FormProps = Shared & { webhook: WebhookView | null; onDone: (created?: NewWebhook) => void };
function WebhookForm({ token, run, saving, webhook, onDone }: FormProps) {
  const [form, setForm] = useState(webhook ? { name: webhook.name, targetUrl: webhook.targetUrl, events: webhook.events, keyHeader: webhook.keyHeader, isActive: webhook.isActive } : EMPTY);
  const [toolKey, setToolKey] = useState('');
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const input = { ...form, ...(toolKey ? { toolKey } : {}) };
    if (webhook) {
      if (await run(() => updateWebhook(token, webhook.id, input), 'Outil enregistré.')) onDone();
      return;
    }
    const created = await run(() => createWebhook(token, input), 'Outil relié.');
    if (created) onDone(created);
  };
  const toggle = (event: WebhookEvent) =>
    setForm({ ...form, events: form.events.includes(event) ? form.events.filter((name) => name !== event) : [...form.events, event] });
  return (
    <form className="panel" autoComplete="off" onSubmit={(event) => void submit(event)}>
      <h2>{webhook ? `Modifier « ${webhook.name} »` : 'Relier un outil'}</h2>
      <p className="muted">La caisse prévient l’outil dès qu’une chose change. Il vous donne une adresse (souvent appelée « webhook ») et, s’il en demande une, une clé.</p>
      <div className="form-grid">
        <label>Nom de l’outil<input required maxLength={60} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
        <label className="wide">Adresse donnée par l’outil<input required type="url" maxLength={1000} placeholder="https://" value={form.targetUrl} onChange={(event) => setForm({ ...form, targetUrl: event.target.value })} /></label>
        <label>Clé de l’outil (facultatif)<input type="password" autoComplete="new-password" value={toolKey} placeholder={webhook?.hasToolKey ? 'Enregistrée, inchangée' : ''} onChange={(event) => setToolKey(event.target.value.trim())} /></label>
        <label>Envoyer la clé dans
          <select value={form.keyHeader} onChange={(event) => setForm({ ...form, keyHeader: event.target.value as ToolKeyHeader })}>
            {TOOL_KEY_HEADERS.map((header) => <option key={header} value={header}>{HEADER_LABELS[header]}</option>)}
          </select>
        </label>
      </div>
      <fieldset className="scope-list">
        <legend>Prévenir l’outil pour</legend>
        {WEBHOOK_EVENT_NAMES.map((event) => (
          <label key={event} className="purchase-check"><input type="checkbox" checked={form.events.includes(event)} onChange={() => toggle(event)} /> {WEBHOOK_EVENTS[event]}</label>
        ))}
        {webhook ? <label className="purchase-check"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} /> En marche</label> : null}
      </fieldset>
      <p className="muted">La clé est chiffrée et ne s’affiche plus. Si l’adresse change de serveur, saisissez-la de nouveau. Les avis ne portent jamais les coordonnées d’un client.</p>
      <div className="modal-actions">
        {webhook ? <button type="button" className="secondary-button" onClick={() => onDone()}>Annuler</button> : null}
        <button type="submit" className="primary-button" disabled={saving || form.events.length === 0}>{webhook ? 'Enregistrer' : 'Relier l’outil'}</button>
      </div>
    </form>
  );
}

export function WebhooksTab(props: Shared) {
  const { token, run, saving, fail } = props;
  const [webhooks, setWebhooks] = useState<WebhookView[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDeliveryView[]>([]);
  const [edited, setEdited] = useState<WebhookView | null>(null);
  const [version, setVersion] = useState(0);
  const [secret, setSecret] = useState<NewWebhook | null>(null);
  const reload = useCallback(() => {
    getWebhooks(token).then(setWebhooks, fail);
    getDeliveries(token).then(setDeliveries, fail);
  }, [fail, token]);
  useEffect(() => {
    reload();
    const timer = setInterval(reload, 20_000);
    return () => clearInterval(timer);
  }, [reload]);
  const done = (created?: NewWebhook) => {
    if (created) setSecret(created);
    setEdited(null);
    setVersion(version + 1);
    reload();
  };
  const renew = async (webhook: WebhookView) => {
    if (!window.confirm(`Renouveler le secret de « ${webhook.name} » ? L’ancien ne vaudra plus rien.`)) return;
    const renewed = await run(() => renewWebhookSecret(token, webhook.id), 'Secret renouvelé.');
    if (renewed) setSecret(renewed);
  };
  const remove = async (webhook: WebhookView) => {
    if (!window.confirm(`Retirer « ${webhook.name} » ? La caisse ne le préviendra plus.`)) return;
    await run(() => removeWebhook(token, webhook.id), 'Outil retiré.');
    done();
  };
  return (
    <>
      {secret ? (
        <SecretOnce key={secret.signingSecret} title={`Secret de signature de « ${secret.name} »`} value={secret.signingSecret} onClose={() => setSecret(null)}>
          À donner à l’outil s’il vérifie d’où viennent les avis (format Standard Webhooks). Il ne s’affichera plus, mais vous pourrez le renouveler.
        </SecretOnce>
      ) : null}
      <WebhookForm key={`${edited?.id ?? 'new'}-${version}`} {...props} webhook={edited} onDone={done} />
      {webhooks.length > 0 ? (
        <section className="panel">
          <h2>Outils reliés</h2>
          <div className="table-scroll">
            <table className="report-table activity-table">
              <thead><tr><th>Outil</th><th>Prévenu pour</th><th>État</th><th /></tr></thead>
              <tbody>
                {webhooks.map((webhook) => (
                  <tr key={webhook.id}>
                    <td className="activity-details"><strong>{webhook.name}</strong><div className="muted">{new URL(webhook.targetUrl).host}</div><div className="muted">{webhook.branchName}</div></td>
                    <td className="activity-details">{webhook.events.map((event) => WEBHOOK_EVENTS[event]).join(', ')}</td>
                    <td>{webhook.isActive ? 'En marche' : 'Arrêté'}</td>
                    <td className="activity-details">
                      <button type="button" className="text-button" disabled={saving} onClick={() => void run(() => testWebhook(token, webhook.id), 'L’outil a bien reçu l’essai.')}>Essayer</button>{' '}
                      <button type="button" className="text-button" onClick={() => setEdited(webhook)}>Modifier</button>{' '}
                      <button type="button" className="text-button" disabled={saving} onClick={() => void renew(webhook)}>Nouveau secret</button>{' '}
                      <button type="button" className="text-button" disabled={saving} onClick={() => void remove(webhook)}>Retirer</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h2>Derniers avis</h2>
          {deliveries.length === 0 ? <p className="empty-state">Aucun avis envoyé pour l’instant.</p> : (
            <div className="table-scroll">
              <table className="report-table activity-table">
                <thead><tr><th>Date</th><th>Outil</th><th>Avis</th><th>État</th></tr></thead>
                <tbody>
                  {deliveries.map((delivery) => (
                    <tr key={delivery.id}>
                      <td>{momentOf(delivery.sentAt ?? delivery.createdAt)}</td>
                      <td>{delivery.webhookName}</td>
                      <td className="activity-details">{WEBHOOK_EVENTS[delivery.event]}</td>
                      <td className="activity-details">
                        <strong>{MESSAGE_STATUS_LABELS[delivery.status]}</strong>
                        {delivery.error ? <div className="muted">{delivery.error}</div> : null}
                        {delivery.status === 'failed' ? <button type="button" className="text-button" disabled={saving} onClick={() => void run(() => retryDelivery(token, delivery.id), 'L’avis repart dans quelques secondes.').then(reload)}>Renvoyer</button> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : null}
    </>
  );
}

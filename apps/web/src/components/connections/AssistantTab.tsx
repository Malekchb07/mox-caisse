import type { AssistantState, AssistantTurn } from '@caisse/types';
import { FormEvent, useCallback, useEffect, useState } from 'react';

import { askAssistant, getAssistant, removeAssistantKey, saveAssistant } from '../../lib/connections-api';
import type { Shared } from '../exploitation/shared';

const EXAMPLES = ['Quels articles ont fait le plus de ventes cette semaine ?', 'Que dois-je recommander en priorité ?', 'Mes ventes de ce mois, comparées au mois dernier ?'];

function Settings({ token, run, saving, state, onSaved }: Shared & { state: AssistantState; onSaved: (state: AssistantState) => void }) {
  const [apiKey, setApiKey] = useState('');
  const [limit, setLimit] = useState(String(state.dailyLimit));
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(
      () => saveAssistant(token, { dailyLimit: Number(limit), ...(apiKey ? { apiKey } : {}) }),
      apiKey ? 'Clé acceptée par Anthropic et enregistrée.' : 'Réglage enregistré.',
    );
    if (saved) onSaved(saved);
  };
  const remove = async () => {
    if (!window.confirm('Retirer votre clé Claude de la caisse ?')) return;
    if ((await run(() => removeAssistantKey(token), 'Clé retirée.')) !== null) onSaved({ ...state, hasKey: false });
  };
  return (
    <form className="panel" autoComplete="off" onSubmit={(event) => void submit(event)}>
      <h2>Votre clé Claude</h2>
      <p className="muted">Créez une clé sur platform.claude.com, puis collez-la ici. Les questions sont facturées par Anthropic sur votre compte, séparément d’un abonnement Claude.</p>
      <div className="form-grid">
        <label>Clé API<input type="password" autoComplete="new-password" required={!state.hasKey} value={apiKey} placeholder={state.hasKey ? 'Enregistrée, inchangée' : 'sk-ant-…'} onChange={(event) => setApiKey(event.target.value.trim())} /></label>
        <label>Questions par jour, au plus<input type="number" min="1" max="500" required value={limit} onChange={(event) => setLimit(event.target.value)} /></label>
      </div>
      <p className="muted">Claude reçoit vos articles, stocks, ventes, marges et commandes, sans nom ni téléphone de client. Ces données sont traitées hors de Tunisie. Il ne peut rien modifier.</p>
      <div className="modal-actions">
        {state.hasKey ? <button type="button" className="secondary-button" disabled={saving} onClick={() => void remove()}>Retirer la clé</button> : null}
        <button type="submit" className="primary-button" disabled={saving}>Enregistrer</button>
      </div>
    </form>
  );
}

export function AssistantTab(props: Shared) {
  const { token, run, saving, fail } = props;
  const [state, setState] = useState<AssistantState | null>(null);
  const [version, setVersion] = useState(0);
  const [turns, setTurns] = useState<AssistantTurn[]>([]);
  const [question, setQuestion] = useState('');
  const reload = useCallback(() => { getAssistant(token).then(setState, fail); }, [fail, token]);
  useEffect(reload, [reload]);
  if (!state) return <p className="muted">Chargement…</p>;
  const ask = async (event: FormEvent) => {
    event.preventDefault();
    const reply = await run(() => askAssistant(token, question, turns.slice(-6)), 'Réponse reçue.');
    if (reply) {
      setTurns([...turns, { question, answer: reply.answer }]);
      setQuestion('');
    }
    reload();
  };
  return (
    <>
      {state.hasKey ? (
        <section className="panel">
          <div className="panel-toolbar">
            <div><h2>Interroger votre magasin</h2><p className="muted">{state.usedToday} question{state.usedToday > 1 ? 's' : ''} sur {state.dailyLimit} aujourd’hui.</p></div>
            {turns.length > 0 ? <button type="button" className="secondary-button" disabled={saving} onClick={() => setTurns([])}>Nouvelle conversation</button> : null}
          </div>
          <div aria-live="polite">
            {turns.map((turn, index) => (
              <div key={index} className="assistant-turn"><strong>{turn.question}</strong><p>{turn.answer}</p></div>
            ))}
          </div>
          <form onSubmit={(event) => void ask(event)}>
            <div className="form-grid">
              <label className="wide">Votre question<textarea required rows={2} maxLength={1000} value={question} onChange={(event) => setQuestion(event.target.value)} /></label>
            </div>
            {turns.length === 0 ? (
              <div className="preset-actions">
                {EXAMPLES.map((example) => <button key={example} type="button" className="text-button" onClick={() => setQuestion(example)}>{example}</button>)}
              </div>
            ) : null}
            <div className="modal-actions"><button type="submit" className="primary-button" disabled={saving}>{saving ? 'Claude cherche…' : 'Demander'}</button></div>
          </form>
          <p className="muted">Claude peut se tromper : vérifiez un chiffre important dans « Rapports ».</p>
        </section>
      ) : null}
      <Settings key={version} {...props} state={state} onSaved={(saved) => { setState(saved); setVersion(version + 1); }} />
    </>
  );
}

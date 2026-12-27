import { FormEvent, useCallback, useEffect, useState } from 'react';

import { useAuth } from '../auth/AuthContext';
import { errorMessage } from '../lib/quantity';
import {
  deleteFamily,
  exportProducts,
  getFamilies,
  importProducts,
  ImportResult,
  ProductFamily,
  saveFamily,
} from '../lib/stock-api';

const EMPTY = { id: null as string | null, name: '', parentId: '' };

export function FamiliesPanel({ onChanged }: { onChanged: () => void }) {
  const { token } = useAuth();
  const [families, setFamilies] = useState<ProductFamily[]>([]);
  const [draft, setDraft] = useState(EMPTY);
  const [error, setError] = useState('');

  const load = useCallback(
    () =>
      getFamilies(token)
        .then(setFamilies)
        .catch((failure: unknown) => setError(errorMessage(failure, 'Familles indisponibles.'))),
    [token],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<unknown>) => {
    setError('');
    try {
      await action();
      setDraft(EMPTY);
      await load();
      onChanged();
    } catch (failure) {
      setError(errorMessage(failure, 'Modification impossible.'));
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run(() =>
      saveFamily(token, draft.id, { name: draft.name, parentId: draft.parentId || null }),
    );
  };

  const roots = families.filter((family) => !family.parentId);
  const ordered = roots.flatMap((root) => [
    root,
    ...families.filter((family) => family.parentId === root.id),
  ]);

  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>Familles</h2>
          <p className="muted">Renommer une famille met à jour tous ses articles.</p>
        </div>
      </div>
      {error ? <div className="notice error-notice">{error}</div> : null}
      <form className="form-grid" onSubmit={submit}>
        <label>
          {draft.id ? 'Nouveau nom' : 'Nouvelle famille'}
          <input
            required
            maxLength={100}
            value={draft.name}
            onChange={(event) => setDraft({ ...draft, name: event.target.value })}
          />
        </label>
        <label>
          Sous-famille de
          <select
            value={draft.parentId}
            onChange={(event) => setDraft({ ...draft, parentId: event.target.value })}
          >
            <option value="">Aucune (famille principale)</option>
            {roots
              .filter((family) => family.id !== draft.id)
              .map((family) => (
                <option key={family.id} value={family.id}>
                  {family.name}
                </option>
              ))}
          </select>
        </label>
        <div className="row-actions">
          <button type="submit" className="primary-button">
            {draft.id ? 'Enregistrer' : 'Ajouter'}
          </button>
          {draft.id ? (
            <button type="button" className="secondary-button" onClick={() => setDraft(EMPTY)}>
              Annuler
            </button>
          ) : null}
        </div>
      </form>
      <div className="table-scroll">
        <table>
          <tbody>
            {ordered.map((family) => (
              <tr key={family.id}>
                <td>
                  {family.parentId ? '— ' : ''}
                  {family.name}
                </td>
                <td className="cell-muted">{family.productCount} article(s)</td>
                <td>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      setDraft({
                        id: family.id,
                        name: family.name,
                        parentId: family.parentId ?? '',
                      })
                    }
                  >
                    Modifier
                  </button>
                  {family.productCount === 0 ? (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void run(() => deleteFamily(token, family.id))}
                    >
                      Supprimer
                    </button>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function ImportExportPanel({ onImported }: { onImported: () => void }) {
  const { token } = useAuth();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      setError(errorMessage(failure, 'Opération impossible.'));
    } finally {
      setBusy(false);
    }
  };
  const download = () =>
    run(async () => {
      const url = URL.createObjectURL(await exportProducts(token));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'articles.csv';
      link.click();
      URL.revokeObjectURL(url);
    });
  const send = (selected: File, apply: boolean) =>
    run(async () => {
      const outcome = await importProducts(token, selected, apply);
      setResult(outcome);
      if (outcome.applied) onImported();
    });

  return (
    <section className="panel">
      <div className="panel-toolbar">
        <div>
          <h2>Import et export Excel</h2>
          <p className="muted">
            Exportez la liste, modifiez-la dans Excel, enregistrez au format CSV puis importez-la.
            Un code-barres connu met l’article à jour, un nouveau le crée.
          </p>
        </div>
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => void download()}
        >
          Exporter les articles
        </button>
      </div>
      <input
        type="file"
        accept=".csv,text/csv"
        aria-label="Fichier CSV à importer"
        disabled={busy}
        onChange={(event) => {
          const selected = event.target.files?.[0] ?? null;
          setFile(selected);
          setResult(null);
          setError('');
          if (selected) void send(selected, false);
        }}
      />
      {error ? <div className="notice error-notice">{error}</div> : null}
      {result && result.errorCount > 0 ? (
        <div className="notice error-notice">
          <div>
            <strong>{result.errorCount} erreur(s) : rien n’a été importé.</strong>
            <ul>
              {result.errors.map((item) => (
                <li key={`${item.line}-${item.message}`}>
                  Ligne {item.line} : {item.message}
                </li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}
      {result && result.errorCount === 0 ? (
        <div className="notice">
          <div>
            {result.applied ? 'Import terminé' : 'Fichier valide'} : {result.created} article(s)
            créé(s), {result.updated} mis à jour.
            {result.ignoredStock > 0
              ? ` Le stock de ${result.ignoredStock} article(s) existant(s) n’est pas repris : corrigez-le par un inventaire.`
              : ''}
          </div>
          {!result.applied && file ? (
            <button
              type="button"
              className="primary-button"
              disabled={busy}
              onClick={() => void send(file, true)}
            >
              Importer
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

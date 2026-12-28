import { useState } from 'react';

/** Valeur montrée une seule fois : elle reste affichée tant que la personne ne la ferme pas. */
export function SecretOnce(props: { title: string; value: string; children: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(props.value);
      setCopied(true);
    } catch {
      // Sans https, le navigateur refuse : la valeur reste à sélectionner à la main.
      setCopied(false);
    }
  };
  return (
    <section className="panel secret-once" role="status">
      <h2>{props.title}</h2>
      <p>{props.children}</p>
      <input readOnly aria-label={props.title} value={props.value} onFocus={(event) => event.target.select()} />
      <div className="report-actions">
        <button type="button" className="primary-button" onClick={() => void copy()}>{copied ? 'Copié ✓' : 'Copier'}</button>
        <button type="button" className="secondary-button" onClick={props.onClose}>C’est noté, fermer</button>
      </div>
    </section>
  );
}

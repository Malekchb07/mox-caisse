import { BUSINESS_TYPE_LABELS } from '@caisse/types';
import { Link } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';

export function PosPage() {
  const workspace = useWorkspace();
  const { logout } = useAuth();
  const hospitality = workspace.posProfile === 'hospitality';

  return (
    <main className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">{BUSINESS_TYPE_LABELS[workspace.businessType]}</p>
          <h1>{hospitality ? 'Caisse salle' : 'Caisse boutique'}</h1>
          <p className="muted">
            {workspace.company.name} · {workspace.branch.name}
          </p>
        </div>
        <div className="header-actions">
          <Link to="/orders">Commandes</Link>
          {workspace.modules.includes('backoffice.dashboard') ? <Link to="/">Back-office</Link> : null}
          <button type="button" className="ghost" onClick={logout}>
            Déconnexion
          </button>
        </div>
      </header>
      <section className="pos-layout">
        {hospitality ? (
          <>
            <article>
              <h2>Plan de salle</h2>
              <p>Tables, tickets ouverts et envoi cuisine — le même modèle que l’app tablette.</p>
            </article>
            <article>
              <h2>Ticket en cours</h2>
              <p>La prise de commande restauration n’utilise pas le même flux que le scan retail.</p>
            </article>
          </>
        ) : (
          <>
            <article>
              <h2>Catalogue</h2>
              <p>Recherche, code-barres et variantes — adapté boutique, drugstore, épicerie et supérette.</p>
            </article>
            <article>
              <h2>Panier</h2>
              <p>Encaissement cash / carte / mobile, ticket TND, prêt pour l’adaptateur fiscal.</p>
            </article>
          </>
        )}
      </section>
    </main>
  );
}

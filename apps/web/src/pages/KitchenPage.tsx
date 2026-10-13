import { Link } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';

export function KitchenPage() {
  const workspace = useWorkspace();
  const { logout } = useAuth();

  return (
    <main className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Cuisine</p>
          <h1>{workspace.company.name}</h1>
          <p className="muted">{workspace.branch.name}</p>
        </div>
        <div className="header-actions">
          {workspace.modules.includes('pos.floor') ? <Link to="/pos">Salle</Link> : null}
          <button type="button" className="ghost" onClick={logout}>
            Déconnexion
          </button>
        </div>
      </header>
      <section className="grid">
        <article>
          <h2>Tickets</h2>
          <p>Les bons envoyés depuis la salle s’affichent ici. L’écran tablette cuisine utilise le même module.</p>
        </article>
      </section>
    </main>
  );
}

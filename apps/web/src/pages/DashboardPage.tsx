import { BUSINESS_TYPE_LABELS, STAFF_ROLE_LABELS } from '@caisse/types';
import { Link, Navigate } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { landingPath } from '../auth/landing';

export function DashboardPage() {
  const workspace = useWorkspace();
  const { logout } = useAuth();

  if (workspace.landingApp !== 'backoffice') {
    return <Navigate to={landingPath(workspace)} replace />;
  }

  const roleLabel = workspace.user.roles.map((role) => STAFF_ROLE_LABELS[role]).join(', ');

  return (
    <main className="page">
      <header className="page-header">
        <div>
          <p className="eyebrow">Back-office</p>
          <h1>{workspace.company.name}</h1>
          <p className="muted">
            {BUSINESS_TYPE_LABELS[workspace.businessType]} · {workspace.branch.name} · {roleLabel}
          </p>
        </div>
        <div className="header-actions">
          {workspace.modules.includes('pos.floor') ? <Link to="/pos">Ouvrir la caisse</Link> : null}
          <button type="button" className="ghost" onClick={logout}>
            Déconnexion
          </button>
        </div>
      </header>
      <section className="grid">
        <article>
          <h2>Pilotage</h2>
          <p>Ventes, stocks, personnel et fiscalité tunisienne se brancheront ici par modules, sans changer le login.</p>
        </article>
        <article>
          <h2>Session</h2>
          <p>
            Profil caisse : {workspace.posProfile === 'hospitality' ? 'restauration / café' : 'commerce de détail'}.
          </p>
        </article>
      </section>
    </main>
  );
}

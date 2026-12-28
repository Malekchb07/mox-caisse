import { BUSINESS_TYPE_LABELS, STAFF_ROLE_LABELS } from '@caisse/types';
import { NavLink } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { useRegisters } from '../auth/RegisterContext';

export function BackofficeLayout({ children }: { children: React.ReactNode }) {
  const workspace = useWorkspace();
  const { logout } = useAuth();
  const roleLabel = workspace.user.roles.map((role) => STAFF_ROLE_LABELS[role]).join(', ');
  const { activeRegisters, current, choose } = useRegisters();

  return (
    <div className="backoffice-shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark">M</span>
          <span>
            Mox<span className="brand-light">Caisse</span>
          </span>
        </div>
        <div className="tenant-card">
          <span className="tenant-icon">▦</span>
          <span className="tenant-copy">
            <strong>{workspace.company.name}</strong>
            <small>{workspace.branch.name}</small>
          </span>
        </div>
        {activeRegisters.length > 1 ? (
          <label className={`register-picker${current ? '' : ' register-picker-missing'}`}>
            <span>Caisse de ce poste</span>
            <select value={current?.id ?? ''} onChange={(event) => choose(event.target.value)}>
              {current ? null : <option value="">— Choisir —</option>}
              {activeRegisters.map((register) => (
                <option key={register.id} value={register.id}>
                  {register.name} · {register.code}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <p className="nav-caption">ESPACE DE GESTION</p>
        <nav className="side-nav" aria-label="Navigation principale">
          <NavLink to="/" end className={({ isActive }) => (isActive ? 'active' : '')}>
            <span>◫</span> Tableau de bord
          </NavLink>
          {workspace.modules.includes('catalog.products') ? (
            <NavLink to="/products" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>▤</span> Produits
            </NavLink>
          ) : null}
          {workspace.user.roles.some((role) => role === 'owner' || role === 'manager') ? (
            <NavLink to="/stock" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>▦</span> Stock & dépôts
            </NavLink>
          ) : null}
          {workspace.modules.includes('sales.history') ? (
            <NavLink to="/sales" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>↗</span> Ventes
            </NavLink>
          ) : null}
          {workspace.user.roles.some((role) => role !== 'kitchen') ? (
            <NavLink to="/orders" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>⇄</span> Commandes
            </NavLink>
          ) : null}
          {workspace.user.roles.some((role) => role === 'owner' || role === 'manager') ? (
            <NavLink to="/admin" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>⚙</span> Équipe & accès
            </NavLink>
          ) : null}
          {workspace.user.roles.some((role) => role === 'owner' || role === 'manager') ? (
            <NavLink to="/operations" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>▥</span> Tiroir & coffre
            </NavLink>
          ) : null}
          {workspace.user.roles.some(
            (role) => role === 'owner' || role === 'manager' || role === 'accountant',
          ) ? (
            <>
              <NavLink to="/selling" className={({ isActive }) => (isActive ? 'active' : '')}>
                <span>⇧</span> Clients & factures
              </NavLink>
              <NavLink to="/loyalty" className={({ isActive }) => (isActive ? 'active' : '')}>
                <span>★</span> Fidélité
              </NavLink>
              <NavLink to="/purchases" className={({ isActive }) => (isActive ? 'active' : '')}>
                <span>⇩</span> Achats & fournisseurs
              </NavLink>
            </>
          ) : null}
          {workspace.user.roles.some((role) => role === 'owner' || role === 'manager') ? (
            <NavLink to="/pos-settings" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>◧</span> Réglages de caisse
            </NavLink>
          ) : null}
          {workspace.modules.includes('reports') ? (
            <NavLink to="/reports" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>▧</span> Rapports
            </NavLink>
          ) : null}
          {workspace.user.roles.some(
            (role) => role === 'owner' || role === 'manager' || role === 'accountant',
          ) ? (
            <NavLink to="/fiscal" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>§</span> Conformité fiscale
            </NavLink>
          ) : null}
          {workspace.user.roles.some(
            (role) => role === 'owner' || role === 'manager' || role === 'accountant',
          ) ? (
            <NavLink to="/exploitation" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>◉</span> Exploitation
            </NavLink>
          ) : null}
          {workspace.user.roles.includes('owner') ? (
            <NavLink to="/connections" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>⊕</span> Connexions
            </NavLink>
          ) : null}
          {workspace.modules.includes('pos.floor') ? (
            <NavLink to="/pos" className={({ isActive }) => (isActive ? 'active' : '')}>
              <span>▣</span> Caisse
            </NavLink>
          ) : null}
        </nav>
        <div className="sidebar-bottom">
          <span className="user-avatar">
            {(workspace.user.firstName?.[0] ?? workspace.user.email[0]).toUpperCase()}
          </span>
          <span className="user-copy">
            <strong>
              {[workspace.user.firstName, workspace.user.lastName].filter(Boolean).join(' ') ||
                workspace.user.email}
            </strong>
            <small>{roleLabel || BUSINESS_TYPE_LABELS[workspace.businessType]}</small>
          </span>
          <button type="button" className="logout-button" onClick={logout} aria-label="Déconnexion">
            ↪
          </button>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div className="mobile-brand">
            <span className="brand-mark">M</span> MoxCaisse
          </div>
          <span className="topbar-context">{BUSINESS_TYPE_LABELS[workspace.businessType]}</span>
          <span className="topbar-status">
            <i /> Connecté
          </span>
        </header>
        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}

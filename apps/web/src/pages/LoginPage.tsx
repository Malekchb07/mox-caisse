import { FormEvent, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';

import { useAuth } from '../auth/AuthContext';
import { landingPath } from '../auth/landing';

// Sur une adresse publique, le mot de passe de démonstration n'est pas prérempli.
const DEMO_PASSWORD = import.meta.env.VITE_PUBLIC_DEMO === '1' ? '' : 'Password123!';

const DEMO_ACCOUNTS = [
  { email: 'serveur@caisse.com', label: 'Serveur · Café' },
  { email: 'vendeur@caisse.com', label: 'Vendeur · Boutique' },
  { email: 'caissier@caisse.com', label: 'Caissier · Épicerie' },
  { email: 'gerant@caisse.com', label: 'Gérant · Café (back-office)' },
  { email: 'cuisine@caisse.com', label: 'Cuisine · Café' },
];

export function LoginPage() {
  const { login, isAuthenticating, workspace } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');

  if (workspace) {
    return <Navigate to={landingPath(workspace)} replace />;
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    try {
      const nextWorkspace = await login(email, password);
      navigate(landingPath(nextWorkspace), { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Identifiants invalides.');
    }
  };

  return (
    <div className="auth-shell">
      <form className="auth-card" onSubmit={onSubmit}>
        <p className="eyebrow">Caisse POS</p>
        <h1>Connexion</h1>
        <p className="muted">
          Après authentification, le système ouvre l’espace correspondant à l’établissement et au rôle.
        </p>
        <label>
          Email
          <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" autoComplete="email" required />
        </label>
        <label>
          Mot de passe
          <input
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            type="password"
            autoComplete="current-password"
            required
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" disabled={isAuthenticating}>
          {isAuthenticating ? 'Connexion…' : 'Se connecter'}
        </button>
        <div className="demo">
          <p>Comptes de démonstration</p>
          {DEMO_ACCOUNTS.map((account) => (
            <button
              key={account.email}
              type="button"
              className="ghost"
              onClick={() => {
                setEmail(account.email);
                setPassword(DEMO_PASSWORD);
              }}>
              {account.label}
            </button>
          ))}
        </div>
      </form>
    </div>
  );
}

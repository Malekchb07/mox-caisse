import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { getKitchenTickets, KitchenTicket, updateKitchenTicket } from '../lib/api';

type KitchenStatus = KitchenTicket['status'];

const nextStatus: Record<KitchenStatus, 'preparing' | 'ready' | null> = {
  sent: 'preparing',
  preparing: 'ready',
  ready: null,
};

const labels: Record<KitchenStatus, string> = {
  sent: 'Reçu',
  preparing: 'En préparation',
  ready: 'Prêt',
};

const money = new Intl.NumberFormat('fr-TN', {
  style: 'currency',
  currency: 'TND',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

export function KitchenPage() {
  const workspace = useWorkspace();
  const { token, logout } = useAuth();
  const [tickets, setTickets] = useState<KitchenTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now());

  const loadTickets = useCallback(async () => {
    try {
      setTickets(await getKitchenTickets(token));
      setError('');
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : 'Impossible de charger les tickets.',
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadTickets();
    const refreshTimer = window.setInterval(() => void loadTickets(), 10000);
    const clockTimer = window.setInterval(() => setNow(Date.now()), 30000);
    return () => {
      window.clearInterval(refreshTimer);
      window.clearInterval(clockTimer);
    };
  }, [loadTickets]);

  const activeTickets = useMemo(
    () => tickets.filter((ticket) => ticket.status !== 'ready'),
    [tickets],
  );
  const readyTickets = useMemo(
    () => tickets.filter((ticket) => ticket.status === 'ready'),
    [tickets],
  );

  const transition = async (ticket: KitchenTicket, status: 'preparing' | 'ready') => {
    try {
      const updated = await updateKitchenTicket(token, ticket.id, status);
      setTickets((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setError('');
    } catch (updateError) {
      setError(
        updateError instanceof Error
          ? updateError.message
          : 'Impossible de mettre à jour le ticket.',
      );
    }
  };

  const renderTicket = (ticket: KitchenTicket) => {
    const waitedMinutes = Math.max(
      0,
      Math.floor((now - new Date(ticket.createdAt).getTime()) / 60000),
    );
    const following = nextStatus[ticket.status];
    return (
      <article className="metric-card" key={ticket.id}>
        <div className="page-heading">
          <div>
            <p className="eyebrow">{ticket.tableLabel}</p>
            <h2>{labels[ticket.status]}</h2>
          </div>
          <span className={waitedMinutes >= 15 ? 'status-badge status-danger' : 'status-badge'}>
            {waitedMinutes} min
          </span>
        </div>
        <ul>
          {ticket.items.map((item) => (
            <li key={item.id}>
              {item.quantity} × {item.productName}
              <span className="muted"> · {money.format(item.unitPrice * item.quantity)}</span>
            </li>
          ))}
        </ul>
        {following ? (
          <button
            type="button"
            className="secondary-button"
            onClick={() => void transition(ticket, following)}
          >
            {following === 'preparing' ? 'Commencer la préparation' : 'Marquer prêt'}
          </button>
        ) : (
          <button
            type="button"
            className="secondary-button"
            onClick={() => void transition(ticket, 'preparing')}
          >
            Remettre en préparation
          </button>
        )}
      </article>
    );
  };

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
      <section>
        <div className="page-heading">
          <div>
            <h2>Tickets en préparation</h2>
            <p className="muted">
              {activeTickets.length} en cours · {readyTickets.length} prêt(s)
            </p>
          </div>
          <button type="button" className="secondary-button" onClick={() => void loadTickets()}>
            Actualiser
          </button>
        </div>
        {error ? (
          <p role="alert" className="error-message">
            {error}
          </p>
        ) : null}
        {loading ? <p>Chargement des tickets…</p> : null}
        {!loading && tickets.length === 0 && !error ? (
          <p className="muted">Aucun ticket cuisine pour le moment.</p>
        ) : null}
        <div className="grid">
          {activeTickets.map(renderTicket)}
          {readyTickets.map(renderTicket)}
        </div>
      </section>
    </main>
  );
}

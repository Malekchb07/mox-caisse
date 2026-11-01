import { useCallback, useEffect, useMemo, useState } from 'react';

import { BackofficeLayout } from '../components/BackofficeLayout';
import { useAuth, useWorkspace } from '../auth/AuthContext';
import { getSales, Sale } from '../lib/api';

const money = new Intl.NumberFormat('fr-TN', {
  style: 'currency',
  currency: 'TND',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

type Period = 'today' | 'week' | 'all';

function formatDate(date: string): string {
  return new Intl.DateTimeFormat('fr-TN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(date),
  );
}

export function SalesPage() {
  const { token } = useAuth();
  const workspace = useWorkspace();
  const [sales, setSales] = useState<Sale[]>([]);
  const [period, setPeriod] = useState<Period>('today');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadSales = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setSales(await getSales(token));
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : 'Impossible de charger les ventes.',
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  const visibleSales = useMemo(() => {
    const now = new Date();
    const today = new Date(now);
    today.setHours(0, 0, 0, 0);
    const weekStart = new Date(today);
    weekStart.setDate(today.getDate() - 6);
    return sales.filter((sale) => {
      const createdAt = new Date(sale.createdAt);
      if (period === 'today') return createdAt >= today;
      if (period === 'week') return createdAt >= weekStart;
      return true;
    });
  }, [sales, period]);
  const paidSales = visibleSales.filter((sale) => sale.status !== 'cancelled');
  const totalAmount = paidSales.reduce((total, sale) => total + sale.amount, 0);

  return (
    <BackofficeLayout>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Activité</p>
          <h1>Ventes</h1>
          <p className="muted">Suivez les ventes enregistrées à {workspace.branch.name}.</p>
        </div>
        <button
          type="button"
          className="secondary-button refresh-button"
          onClick={() => void loadSales()}
          disabled={loading}
        >
          ↻ Actualiser
        </button>
      </div>

      <section className="metric-row sales-metrics">
        <article className="metric-card">
          <span>Montant affiché</span>
          <strong>{loading ? '—' : money.format(totalAmount)}</strong>
          <small>Hors ventes annulées</small>
        </article>
        <article className="metric-card">
          <span>Nombre de ventes</span>
          <strong>{loading ? '—' : visibleSales.length}</strong>
          <small>Période sélectionnée</small>
        </article>
        <article className="metric-card">
          <span>En attente</span>
          <strong>
            {loading ? '—' : visibleSales.filter((sale) => sale.status === 'pending').length}
          </strong>
          <small>À synchroniser ou confirmer</small>
        </article>
      </section>

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Historique des ventes</h2>
            <p className="muted">{visibleSales.length} opération(s)</p>
          </div>
          <div className="filter-tabs" role="group" aria-label="Période des ventes">
            {(
              [
                ['today', 'Aujourd’hui'],
                ['week', '7 jours'],
                ['all', 'Tout'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={period === value ? 'selected' : ''}
                onClick={() => setPeriod(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {error ? (
          <div className="notice error-notice">
            {error}
            <button className="text-button" onClick={() => void loadSales()}>
              Réessayer
            </button>
          </div>
        ) : null}
        {loading ? (
          <div className="empty-state">Chargement de l’historique…</div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Référence</th>
                  <th>Date et heure</th>
                  <th>Établissement</th>
                  <th>Montant</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {visibleSales.map((sale) => (
                  <tr key={sale.id}>
                    <td className="reference-cell">#{sale.id.slice(0, 8).toUpperCase()}</td>
                    <td className="cell-muted">{formatDate(sale.createdAt)}</td>
                    <td>{workspace.branch.name}</td>
                    <td className="price-cell">{money.format(sale.amount)}</td>
                    <td>
                      <span className={`status-pill status-${sale.status}`}>
                        {sale.status === 'completed'
                          ? 'Terminée'
                          : sale.status === 'cancelled'
                            ? 'Annulée'
                            : 'En attente'}
                      </span>
                    </td>
                  </tr>
                ))}
                {!visibleSales.length ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty-state">Aucune vente pour cette période.</div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </BackofficeLayout>
  );
}

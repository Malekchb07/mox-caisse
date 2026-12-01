import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { BackofficeLayout } from '../components/BackofficeLayout';
import { useAuth, useWorkspace } from '../auth/AuthContext';
import { getInventoryAlerts, getProducts, getSales, Product, Sale } from '../lib/api';

const money = new Intl.NumberFormat('fr-TN', {
  style: 'currency',
  currency: 'TND',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

function startOfDay(date: Date): Date {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

function formatSaleDate(date: string): string {
  return new Intl.DateTimeFormat('fr-TN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(date),
  );
}

export function DashboardPage() {
  const workspace = useWorkspace();
  const { token } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [stockAlerts, setStockAlerts] = useState<Product[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextProducts, nextSales, nextStockAlerts] = await Promise.all([
        getProducts(token),
        getSales(token),
        getInventoryAlerts(token),
      ]);
      setProducts(nextProducts);
      setSales(nextSales);
      setStockAlerts(nextStockAlerts);
    } catch (loadError) {
      setError(
        loadError instanceof Error
          ? loadError.message
          : 'Impossible de charger le tableau de bord.',
      );
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const todaySales = useMemo(() => {
    const today = startOfDay(new Date()).getTime();
    return sales.filter(
      (sale) => new Date(sale.createdAt).getTime() >= today && sale.status === 'completed',
    );
  }, [sales]);
  const todayRevenue = todaySales.reduce((total, sale) => total + sale.amount, 0);
  const lowStock = stockAlerts;
  const week = useMemo(() => {
    const today = startOfDay(new Date());
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(today);
      day.setDate(today.getDate() - (6 - index));
      const daySales = sales.filter((sale) => {
        const saleDate = startOfDay(new Date(sale.createdAt));
        return saleDate.getTime() === day.getTime() && sale.status === 'completed';
      });
      return {
        label: new Intl.DateTimeFormat('fr-TN', { weekday: 'short' }).format(day),
        value: daySales.reduce((total, sale) => total + sale.amount, 0),
      };
    });
  }, [sales]);
  const maxDailyRevenue = Math.max(1, ...week.map((day) => day.value));
  const recentSales = sales.slice(0, 6);

  return (
    <BackofficeLayout>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Vue d’ensemble</p>
          <h1>Bonjour{workspace.user.firstName ? `, ${workspace.user.firstName}` : ''} 👋</h1>
          <p className="muted">Voici l’activité de {workspace.company.name} pour aujourd’hui.</p>
        </div>
        <button
          type="button"
          className="secondary-button refresh-button"
          onClick={() => void loadDashboard()}
          disabled={loading}
        >
          ↻ Actualiser
        </button>
      </div>

      {error ? (
        <div className="notice error-notice">
          {error}
          <button className="text-button" onClick={() => void loadDashboard()}>
            Réessayer
          </button>
        </div>
      ) : null}
      <section className="metric-row">
        <article className="metric-card">
          <span>Chiffre d’affaires aujourd’hui</span>
          <strong>{loading ? '—' : money.format(todayRevenue)}</strong>
          <small>{todaySales.length} vente(s) aujourd’hui</small>
          <span className="metric-icon blue-icon">↗</span>
        </article>
        <article className="metric-card">
          <span>Ventes aujourd’hui</span>
          <strong>{loading ? '—' : todaySales.length}</strong>
          <small>Ventes terminées, remboursements exclus</small>
          <span className="metric-icon violet-icon">▤</span>
        </article>
        <article className="metric-card">
          <span>Produits au catalogue</span>
          <strong>{loading ? '—' : products.length}</strong>
          <small>Articles enregistrés</small>
          <span className="metric-icon green-icon">▣</span>
        </article>
        <article className="metric-card">
          <span>Stock faible</span>
          <strong>{loading ? '—' : lowStock.length}</strong>
          <small>5 unités ou moins</small>
          <span className="metric-icon orange-icon">!</span>
        </article>
      </section>

      <section className="dashboard-grid">
        <article className="panel chart-panel">
          <div className="panel-heading">
            <div>
              <h2>Activité des ventes</h2>
              <p className="muted">Chiffre d’affaires sur les 7 derniers jours</p>
            </div>
            <span className="chart-period">7 jours</span>
          </div>
          {loading ? (
            <div className="empty-state">Chargement des ventes…</div>
          ) : (
            <div
              className="weekly-chart"
              aria-label="Graphique du chiffre d’affaires sur sept jours"
            >
              {week.map((day) => (
                <div className="chart-column" key={day.label}>
                  <span className="chart-value">{day.value ? money.format(day.value) : '—'}</span>
                  <div className="chart-track">
                    <div
                      className="chart-bar"
                      style={{ height: `${Math.max(4, (day.value / maxDailyRevenue) * 100)}%` }}
                    />
                  </div>
                  <span className="chart-label">{day.label}</span>
                </div>
              ))}
            </div>
          )}
        </article>
        <article className="panel low-stock-panel">
          <div className="panel-heading">
            <div>
              <h2>À réapprovisionner</h2>
              <p className="muted">Produits avec 5 unités ou moins</p>
            </div>
            <Link to="/products">Tout voir</Link>
          </div>
          {loading ? (
            <div className="empty-state">Chargement…</div>
          ) : lowStock.length ? (
            <div className="stock-list">
              {lowStock.slice(0, 5).map((product) => (
                <div className="stock-list-row" key={product.id}>
                  <span className="product-placeholder">
                    {product.name.slice(0, 1).toUpperCase()}
                  </span>
                  <strong>{product.name}</strong>
                  <span className="stock-pill stock-low">{product.stock} restant(s)</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="empty-state compact-empty">Aucune alerte de stock pour le moment.</div>
          )}
        </article>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Ventes récentes</h2>
            <p className="muted">Dernières opérations de votre établissement</p>
          </div>
          <Link to="/sales">Voir toutes les ventes →</Link>
        </div>
        {loading ? (
          <div className="empty-state">Chargement des ventes…</div>
        ) : recentSales.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Référence</th>
                  <th>Date</th>
                  <th>Établissement</th>
                  <th>Montant</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {recentSales.map((sale) => (
                  <tr key={sale.id}>
                    <td className="reference-cell">#{sale.id.slice(0, 8).toUpperCase()}</td>
                    <td className="cell-muted">{formatSaleDate(sale.createdAt)}</td>
                    <td>{workspace.branch.name}</td>
                    <td className="price-cell">{money.format(sale.amount)}</td>
                    <td>
                      <span className={`status-pill status-${sale.status}`}>
                        {sale.status === 'completed'
                          ? 'Terminée'
                          : sale.status === 'cancelled'
                            ? sale.refund
                              ? 'Remboursée'
                              : 'Annulée'
                            : 'En attente'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">Aucune vente enregistrée pour le moment.</div>
        )}
      </section>
    </BackofficeLayout>
  );
}

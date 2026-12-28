import { PAYMENT_KIND_LABELS } from '@caisse/types';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { BackofficeLayout } from '../components/BackofficeLayout';
import { useAuth, useWorkspace } from '../auth/AuthContext';
import { ReturnDialog } from '../components/ReturnDialog';
import { createFiscalCopy, getSalesPage, Sale } from '../lib/api';
import { formatQuantity } from '../lib/quantity';

const money = new Intl.NumberFormat('fr-TN', {
  style: 'currency',
  currency: 'TND',
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

type Period = 'today' | 'week' | 'all';
type PaymentFilter = '' | Sale['paymentMethod'];
type StatusFilter = '' | Sale['status'];
const PAGE_SIZE = 25;

function formatDate(date: string): string {
  return new Intl.DateTimeFormat('fr-TN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(date),
  );
}

export function SalesPage() {
  const { token } = useAuth();
  const workspace = useWorkspace();
  const [sales, setSales] = useState<Sale[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [summary, setSummary] = useState({
    completedAmount: 0,
    completedCount: 0,
    pendingCount: 0,
  });
  const [period, setPeriod] = useState<Period>('today');
  const [paymentMethod, setPaymentMethod] = useState<PaymentFilter>('');
  const [status, setStatus] = useState<StatusFilter>('');
  const [page, setPage] = useState(1);
  const [expandedSaleId, setExpandedSaleId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [refundError, setRefundError] = useState('');
  const [returning, setReturning] = useState<Sale | null>(null);
  const navigate = useNavigate();

  const printCopy = async (recordId: string) => {
    setRefundError('');
    try {
      const copy = await createFiscalCopy(token, recordId);
      navigate(`/tickets/${copy.recordId}?print=1`);
    } catch (copyError) {
      setRefundError(
        copyError instanceof Error ? copyError.message : 'Impossible de créer la copie du ticket.',
      );
    }
  };

  const loadSales = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const now = new Date();
      const from = period === 'all' ? undefined : new Date(now);
      if (from) {
        from.setHours(0, 0, 0, 0);
        if (period === 'week') from.setDate(from.getDate() - 6);
      }
      const result = await getSalesPage(token, {
        page,
        pageSize: PAGE_SIZE,
        from: from?.toISOString(),
        to: period === 'all' ? undefined : now.toISOString(),
        paymentMethod: paymentMethod || undefined,
        status: status || undefined,
      });
      setSales(result.items);
      setTotal(result.total);
      setTotalPages(result.totalPages);
      setSummary(result.summary);
      setExpandedSaleId(null);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : 'Impossible de charger les ventes.',
      );
    } finally {
      setLoading(false);
    }
  }, [page, paymentMethod, period, status, token]);

  useEffect(() => {
    void loadSales();
  }, [loadSales]);

  const canRefund = workspace.user.roles.some((role) => ['manager', 'owner'].includes(role));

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
          <strong>{loading ? '—' : money.format(summary.completedAmount)}</strong>
          <small>{summary.completedCount} vente(s) terminée(s)</small>
        </article>
        <article className="metric-card">
          <span>Nombre de ventes</span>
          <strong>{loading ? '—' : total}</strong>
          <small>Résultats filtrés</small>
        </article>
        <article className="metric-card">
          <span>En attente</span>
          <strong>{loading ? '—' : summary.pendingCount}</strong>
          <small>En attente parmi les résultats</small>
        </article>
      </section>

      <section className="panel">
        <div className="panel-toolbar">
          <div>
            <h2>Historique des ventes</h2>
            <p className="muted">{total} opération(s)</p>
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
                onClick={() => {
                  setPage(1);
                  setPeriod(value);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="filter-tabs" role="group" aria-label="Filtres de vente">
            <select
              aria-label="Moyen de paiement"
              value={paymentMethod}
              onChange={(event) => {
                setPage(1);
                setPaymentMethod(event.target.value as PaymentFilter);
              }}
            >
              <option value="">Tous les paiements</option>
              {Object.entries(PAYMENT_KIND_LABELS).map(([kind, label]) => (
                <option key={kind} value={kind}>
                  {label}
                </option>
              ))}
            </select>
            <select
              aria-label="Statut"
              value={status}
              onChange={(event) => {
                setPage(1);
                setStatus(event.target.value as StatusFilter);
              }}
            >
              <option value="">Tous les statuts</option>
              <option value="completed">Terminée</option>
              <option value="cancelled">Annulée / remboursée</option>
              <option value="pending">En attente</option>
            </select>
          </div>
        </div>
        {refundError ? <div className="notice error-notice">{refundError}</div> : null}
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
                {sales.map((sale) => (
                  <Fragment key={sale.id}>
                    <tr>
                      <td className="reference-cell">
                        <button
                          type="button"
                          className="text-button"
                          aria-expanded={expandedSaleId === sale.id}
                          onClick={() =>
                            setExpandedSaleId((current) => (current === sale.id ? null : sale.id))
                          }
                        >
                          {sale.fiscalTickets?.[0]
                            ? `N° ${sale.fiscalTickets[0].ticketNumber}`
                            : `#${sale.id.slice(0, 8).toUpperCase()}`}
                        </button>
                      </td>
                      <td className="cell-muted">{formatDate(sale.createdAt)}</td>
                      <td>{workspace.branch.name}</td>
                      <td className="price-cell">{money.format(sale.amount)}</td>
                      <td>
                        <span className={`status-pill status-${sale.status}`}>
                          {sale.status === 'completed'
                            ? sale.refundedAmount
                              ? 'Retour partiel'
                              : 'Terminée'
                            : sale.status === 'cancelled'
                              ? sale.refund
                                ? 'Remboursée'
                                : 'Annulée'
                              : 'En attente'}
                        </span>
                        {canRefund && sale.status === 'completed' && !sale.refund ? (
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => setReturning(sale)}
                          >
                            Retour
                          </button>
                        ) : null}
                        {canRefund && sale.status === 'completed' && sale.fiscalTickets?.[0] ? (
                          <button
                            type="button"
                            className="text-button"
                            onClick={() =>
                              navigate('/selling', {
                                state: {
                                  ticket: {
                                    saleId: sale.id,
                                    number: sale.fiscalTickets![0]!.ticketNumber,
                                    amount: sale.amount,
                                    customerId: sale.customerId ?? null,
                                  },
                                },
                              })
                            }
                          >
                            Facturer
                          </button>
                        ) : null}
                      </td>
                    </tr>
                    {expandedSaleId === sale.id ? (
                      <tr>
                        <td colSpan={5}>
                          <strong>{sale.customerName}</strong>
                          <ul>
                            {sale.items.map((item, index) => (
                              <li key={`${sale.id}-${index}`}>
                                {formatQuantity(item.quantity, item.unit)} × {item.productName} —{' '}
                                {money.format(item.lineTotal)}
                                {item.promotionName && item.listPrice !== undefined
                                  ? ` · promotion « ${item.promotionName} » (au lieu de ${money.format(item.listPrice)})`
                                  : ''}
                                {item.returnedQuantity
                                  ? ` · retourné : ${formatQuantity(item.returnedQuantity, item.unit)}`
                                  : ''}
                              </li>
                            ))}
                          </ul>
                          <p>
                            Sous-total {money.format(sale.subtotal)} · Remise{' '}
                            {money.format(sale.discount)} · Total {money.format(sale.amount)}
                          </p>
                          {sale.payments?.length ? (
                            <p>
                              Payé :{' '}
                              {sale.payments
                                .map(
                                  (part) =>
                                    `${part.label} ${money.format(part.amount)}${part.reference ? ` (réf. ${part.reference})` : ''}`,
                                )
                                .join(' + ')}
                            </p>
                          ) : null}
                          {sale.refunds?.map((refund) => (
                            <p key={refund.id}>
                              Retour du {formatDate(refund.createdAt)} : {money.format(refund.amount)}
                              {refund.payments.length
                                ? ` rendus en ${refund.payments.map((part) => part.label).join(' + ')}`
                                : ''}{' '}
                              · {refund.reason}
                            </p>
                          ))}
                          {sale.fiscalTickets?.length ? (
                            <div className="fiscal-ticket-links">
                              {sale.fiscalTickets.map((ticket) => (
                                <span key={ticket.recordId}>
                                  Ticket {ticket.operationType === 'refund' ? 'de remboursement' : 'de vente'}{' '}
                                  n° {ticket.ticketNumber} ·{' '}
                                  <button
                                    type="button"
                                    className="text-button"
                                    onClick={() => navigate(`/tickets/${ticket.recordId}`)}
                                  >
                                    Voir
                                  </button>{' '}
                                  <button
                                    type="button"
                                    className="text-button"
                                    onClick={() => void printCopy(ticket.recordId)}
                                  >
                                    Imprimer une copie
                                  </button>
                                </span>
                              ))}
                            </div>
                          ) : (
                            <p className="muted">Aucun ticket fiscal (vente antérieure au journal).</p>
                          )}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
                {!sales.length ? (
                  <tr>
                    <td colSpan={5}>
                      <div className="empty-state">Aucune vente pour ces filtres.</div>
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        )}
        {totalPages > 1 ? (
          <div className="panel-toolbar">
            <button
              type="button"
              className="secondary-button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={page <= 1 || loading}
            >
              Précédent
            </button>
            <span className="muted">
              Page {page} / {totalPages}
            </span>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={page >= totalPages || loading}
            >
              Suivant
            </button>
          </div>
        ) : null}
      </section>
      {returning ? (
        <ReturnDialog
          sale={returning}
          onClose={() => setReturning(null)}
          onDone={() => {
            setReturning(null);
            void loadSales();
          }}
        />
      ) : null}
    </BackofficeLayout>
  );
}

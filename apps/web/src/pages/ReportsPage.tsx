import type {
  RefundsReport,
  ReportComparison,
  SalesReport,
  SalesReportGroup,
  StockValueReport,
  VatReport,
} from '@caisse/types';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Navigate } from 'react-router-dom';

import { useAuth, useWorkspace } from '../auth/AuthContext';
import { useRegisters } from '../auth/RegisterContext';
import { BackofficeLayout } from '../components/BackofficeLayout';
import { LabelsPanel } from '../components/LabelsPanel';
import { getProducts, Product } from '../lib/api';
import { errorMessage } from '../lib/quantity';
import {
  getRefundsReport,
  getSalesReport,
  getStockReport,
  getVatReport,
  ReportFilters,
} from '../lib/reports-api';
import { getWarehouses, Warehouse } from '../lib/stock-api';
import { downloadXlsx, SheetCell, SheetColumn } from '../lib/xlsx';

const TABS = [
  { id: 'sales', label: 'Ventes et marges' },
  { id: 'refunds', label: 'Retours et annulations' },
  { id: 'vat', label: 'TVA' },
  { id: 'stock', label: 'Valeur du stock' },
  { id: 'labels', label: 'Étiquettes' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const GROUPS: Record<SalesReportGroup, string> = {
  product: 'Article',
  family: 'Famille',
  user: 'Caissier',
  register: 'Caisse',
  hour: 'Heure',
  day: 'Jour',
};

const UNITS = { piece: 'pièce', kg: 'kg', litre: 'L', metre: 'm' };

const numberFormat = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const money = (millimes: number) => numberFormat.format(millimes / 1000);
const dinars = (millimes: number | null | undefined) =>
  millimes === null || millimes === undefined ? null : millimes / 1000;
const percent = (value: number | null) =>
  value === null ? '—' : `${value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
const dayLabel = (day: string) => day.split('-').reverse().join('/');
const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('fr-FR', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: 'Africa/Tunis',
  }).format(new Date(iso));

/** Date du jour à Tunis, décalée d'un nombre de jours. */
const tunisDay = (offset = 0) =>
  new Date(Date.now() + 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10);
const monthDay = (monthOffset: number, day: number) => {
  const [year, month] = tunisDay().split('-').map(Number);
  return new Date(Date.UTC(year!, month! - 1 + monthOffset, day)).toISOString().slice(0, 10);
};
const PRESETS: Array<{ label: string; period: () => { from: string; to: string } }> = [
  { label: 'Aujourd’hui', period: () => ({ from: tunisDay(), to: tunisDay() }) },
  { label: 'Hier', period: () => ({ from: tunisDay(-1), to: tunisDay(-1) }) },
  { label: '7 jours', period: () => ({ from: tunisDay(-6), to: tunisDay() }) },
  { label: 'Ce mois', period: () => ({ from: monthDay(0, 1), to: tunisDay() }) },
  { label: 'Mois dernier', period: () => ({ from: monthDay(-1, 1), to: monthDay(0, 0) }) },
];

type Report =
  | { tab: 'sales'; data: SalesReport }
  | { tab: 'refunds'; data: RefundsReport }
  | { tab: 'vat'; data: VatReport }
  | { tab: 'stock'; data: StockValueReport };

export function ReportsPage() {
  const { token } = useAuth();
  const { user } = useWorkspace();
  const { registers } = useRegisters();
  const manager = user.roles.some((role) => role === 'owner' || role === 'manager');
  const allowed = manager || user.roles.includes('accountant');

  const [tab, setTab] = useState<Tab>('sales');
  const [filters, setFilters] = useState<ReportFilters>({
    ...PRESETS[0]!.period(),
    basis: 'operation',
    registerId: '',
  });
  const [groupBy, setGroupBy] = useState<SalesReportGroup>('product');
  const [compare, setCompare] = useState<ReportComparison | ''>('');
  const [stockDate, setStockDate] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [warehouses, setWarehouses] = useState<Warehouse[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  /** Seule la dernière demande s'affiche, même si une plus ancienne répond après elle. */
  const request = useRef(0);

  useEffect(() => {
    if (!manager) return;
    getWarehouses(token).then(setWarehouses, () => undefined);
  }, [manager, token]);

  const load = useCallback(async () => {
    const id = ++request.current;
    setLoading(true);
    setError('');
    try {
      let next: Report | null = null;
      if (tab === 'sales') {
        next = { tab, data: await getSalesReport(token, filters, groupBy, compare) };
      } else if (tab === 'refunds') next = { tab, data: await getRefundsReport(token, filters) };
      else if (tab === 'vat') next = { tab, data: await getVatReport(token, filters) };
      else if (tab === 'stock') {
        next = { tab, data: await getStockReport(token, stockDate, warehouseId) };
      } else {
        const list = await getProducts(token);
        if (id === request.current) setProducts(list);
      }
      if (id === request.current) setReport(next);
    } catch (failure) {
      if (id !== request.current) return;
      setReport(null);
      setError(errorMessage(failure, 'Rapport indisponible.'));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [compare, filters, groupBy, stockDate, tab, token, warehouseId]);

  // Une date incomplète pendant la saisie ne lance pas de demande.
  const ready = tab === 'labels' || tab === 'stock' || Boolean(filters.from && filters.to);
  useEffect(() => {
    if (allowed && ready) void load();
  }, [allowed, load, ready]);

  if (!allowed) return <Navigate to="/" replace />;

  const patch = (change: Partial<ReportFilters>) => setFilters((current) => ({ ...current, ...change }));
  const current = report?.tab === tab ? report : null;
  const title =
    tab === 'stock'
      ? `Stock au ${dayLabel(stockDate || tunisDay())}`
      : `Du ${dayLabel(filters.from)} au ${dayLabel(filters.to)}`;

  return (
    <BackofficeLayout>
      {tab === 'labels' ? null : (
        <style>{`@media print {
          @page { size: A4 landscape; margin: 10mm; }
          .sidebar, .topbar, .report-filters, .report-actions, .filter-tabs { display: none !important; }
          .backoffice-shell { display: block; }
          .main-shell, .main-content { width: auto; margin: 0; padding: 0; }
          .panel, .metric-card { box-shadow: none; }
          .table-scroll { overflow: visible; }
          .report-table { white-space: normal; }
          .report-table th, .report-table td { height: auto; padding: 5px 6px; }
          .report-table tr { break-inside: avoid; }
        }`}</style>
      )}
      <div className="page-heading">
        <div>
          <p className="eyebrow">Gestion</p>
          <h1>Rapports et éditions</h1>
          <p className="muted">Montants en dinars, calculés sur le journal fiscal comme les clôtures Z.</p>
        </div>
        <div className="filter-tabs" role="tablist">
          {TABS.filter((item) => item.id !== 'labels' || manager).map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab === item.id}
              className={tab === item.id ? 'selected' : ''}
              onClick={() => setTab(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
      {error ? <div className="notice error-notice">{error}</div> : null}

      {tab === 'labels' ? (
        <LabelsPanel products={products} />
      ) : (
        <>
          <section className="panel report-filters">
            {tab === 'stock' ? (
              <div className="form-grid stock-line">
                <label>
                  Stock en fin de journée du
                  <input type="date" max={tunisDay()} value={stockDate} onChange={(event) => setStockDate(event.target.value)} />
                  <small>Vide : stock actuel.</small>
                </label>
                {warehouses.length > 1 ? (
                  <label>
                    Dépôt
                    <select value={warehouseId} onChange={(event) => setWarehouseId(event.target.value)}>
                      <option value="">Tous les dépôts</option>
                      {warehouses.map((warehouse) => (
                        <option key={warehouse.id} value={warehouse.id}>
                          {warehouse.branchName} · {warehouse.name}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
            ) : (
              <>
                <div className="report-actions">
                  {PRESETS.map((preset) => (
                    <button key={preset.label} type="button" className="text-button" onClick={() => patch(preset.period())}>
                      {preset.label}
                    </button>
                  ))}
                </div>
                <div className="form-grid stock-line">
                  <label>
                    Du
                    <input type="date" max={filters.to} value={filters.from} onChange={(event) => patch({ from: event.target.value })} />
                  </label>
                  <label>
                    Au
                    <input type="date" min={filters.from} value={filters.to} onChange={(event) => patch({ to: event.target.value })} />
                  </label>
                  <label>
                    Dates
                    <select value={filters.basis} onChange={(event) => patch({ basis: event.target.value as ReportFilters['basis'] })}>
                      <option value="operation">Jour de la vente</option>
                      <option value="closure">Jour de la clôture Z</option>
                    </select>
                  </label>
                  {registers.length > 1 ? (
                    <label>
                      Caisse
                      <select value={filters.registerId} onChange={(event) => patch({ registerId: event.target.value })}>
                        <option value="">Toutes les caisses</option>
                        {registers.map((register) => (
                          <option key={register.id} value={register.id}>{register.name}</option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  {tab === 'sales' ? (
                    <>
                      <label>
                        Regrouper par
                        <select value={groupBy} onChange={(event) => setGroupBy(event.target.value as SalesReportGroup)}>
                          {Object.entries(GROUPS).map(([value, label]) => (
                            <option key={value} value={value}>{label}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Comparer avec
                        <select value={compare} onChange={(event) => setCompare(event.target.value as ReportComparison | '')}>
                          <option value="">Rien</option>
                          <option value="previous">La période précédente</option>
                          <option value="year">L’année précédente</option>
                        </select>
                      </label>
                    </>
                  ) : null}
                </div>
              </>
            )}
          </section>
          {loading && !current ? <p className="muted">Calcul du rapport…</p> : null}
          <div aria-busy={loading} className={loading ? 'report-stale' : ''}>
            {current?.tab === 'sales' ? <SalesTab report={current.data} title={title} /> : null}
            {current?.tab === 'refunds' ? <RefundsTab report={current.data} title={title} /> : null}
            {current?.tab === 'vat' ? <VatTab report={current.data} title={title} /> : null}
            {current?.tab === 'stock' ? <StockTab report={current.data} title={title} /> : null}
          </div>
        </>
      )}
    </BackofficeLayout>
  );
}

type Column = SheetColumn & {
  /** Affichage à l'écran ; par défaut selon le format. */
  hidden?: boolean;
};

function display(value: SheetCell, column: Column): string {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value;
  if (column.format === 'money') return numberFormat.format(value);
  if (column.format === 'percent') return percent(value);
  return value.toLocaleString('fr-FR', { maximumFractionDigits: 3 });
}

/** Le même tableau à l'écran, à l'impression et dans Excel. */
function ReportTable(props: {
  title: string;
  fileName: string;
  columns: Column[];
  rows: SheetCell[][];
  totals?: SheetCell[];
  empty: string;
}) {
  const { columns, rows, totals } = props;
  const className = (column: Column) => (column.format && column.format !== 'text' ? 'number' : '');
  const visible = columns.map((column, index) => ({ column, index })).filter(({ column }) => !column.hidden);
  return (
    <section className="panel">
      <div className="panel-toolbar">
        <h2>{props.title}</h2>
        <div className="report-actions">
          <button type="button" className="secondary-button" disabled={rows.length === 0} onClick={() => window.print()}>
            Imprimer
          </button>
          <button
            type="button"
            className="primary-button"
            disabled={rows.length === 0}
            onClick={() => downloadXlsx(props.fileName, columns, totals ? [...rows, totals] : rows)}
          >
            Exporter vers Excel
          </button>
        </div>
      </div>
      {rows.length === 0 ? (
        <p className="empty-state">{props.empty}</p>
      ) : (
        <div className="table-scroll">
          <table className="report-table">
            <thead>
              <tr>
                {visible.map(({ column }) => (
                  <th key={column.header} className={className(column)}>{column.header}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {visible.map(({ column, index }) => (
                    <td key={column.header} className={className(column)}>{display(row[index], column)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
            {totals ? (
              <tfoot>
                <tr>
                  {visible.map(({ column, index }) => (
                    <td key={column.header} className={className(column)}>
                      {totals[index] === null || totals[index] === undefined ? '' : display(totals[index], column)}
                    </td>
                  ))}
                </tr>
              </tfoot>
            ) : null}
          </table>
        </div>
      )}
    </section>
  );
}

function Metric({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <article className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

/** Évolution en pourcentage, null si la base de comparaison est nulle. */
const evolution = (now: number, before: number) =>
  before > 0 ? Math.round(((now - before) / before) * 1000) / 10 : null;

function SalesTab({ report, title }: { report: SalesReport; title: string }) {
  const { totals, comparison, closures, groupBy } = report;
  const isProduct = groupBy === 'product';
  const columns: Column[] = [
    { header: GROUPS[groupBy], width: 34 },
    ...(isProduct
      ? [{ header: 'Quantité', format: 'quantity' as const }, { header: 'Unité', width: 9 }]
      : [
          { header: 'Tickets', format: 'integer' as const },
          { header: 'Retours', format: 'integer' as const },
        ]),
    { header: 'Ventes TTC', format: 'money' },
    { header: 'Rendu TTC', format: 'money' },
    { header: 'Net TTC', format: 'money' },
    { header: 'Net HT', format: 'money' },
    { header: 'TVA', format: 'money' },
    { header: 'Coût HT', format: 'money' },
    { header: 'Marge HT', format: 'money' },
    { header: 'Marge %', format: 'percent' },
    { header: 'HT sans coût connu', format: 'money', hidden: totals.uncostedHtMillimes === 0 },
    ...(comparison
      ? [
          { header: 'Net TTC comparé', format: 'money' as const },
          { header: 'Évolution', format: 'percent' as const },
        ]
      : []),
  ];
  const amounts = (row: SalesReport['totals'], compared: number | undefined): SheetCell[] => [
    dinars(row.salesMillimes),
    dinars(row.refundsMillimes),
    dinars(row.netMillimes),
    dinars(row.htMillimes),
    dinars(row.taxMillimes),
    row.marginMillimes === null ? null : dinars(row.costMillimes),
    dinars(row.marginMillimes),
    row.marginRate,
    dinars(row.uncostedHtMillimes),
    ...(comparison ? [dinars(compared ?? 0), evolution(row.netMillimes, compared ?? 0)] : []),
  ];
  const rows = report.rows.map((row): SheetCell[] => [
    groupBy === 'day' ? dayLabel(row.label) : row.label,
    ...(isProduct ? [row.quantity ?? 0, UNITS[row.unit ?? 'piece']] : [row.saleCount, row.refundCount]),
    ...amounts(row, row.comparedMillimes),
  ]);
  const averageTicket = totals.saleCount ? Math.round(totals.salesMillimes / totals.saleCount) : 0;
  const change = comparison ? evolution(totals.netMillimes, comparison.totals.netMillimes) : null;
  return (
    <>
      <section className="metric-row">
        <Metric
          label="Net TTC"
          value={money(totals.netMillimes)}
          detail={
            comparison
              ? `${money(comparison.totals.netMillimes)} du ${dayLabel(comparison.from)} au ${dayLabel(comparison.to)}${change === null ? '' : ` (${change > 0 ? '+' : ''}${percent(change)})`}`
              : `Après déduction de ${money(totals.refundsMillimes)} rendus aux clients`
          }
        />
        <Metric label="Net HT" value={money(totals.htMillimes)} detail={`TVA : ${money(totals.taxMillimes)}`} />
        <Metric
          label="Marge HT"
          value={totals.marginMillimes === null ? '—' : money(totals.marginMillimes)}
          detail={totals.marginRate === null ? 'Aucun coût connu' : `${percent(totals.marginRate)} du HT`}
        />
        <Metric label="Tickets" value={String(totals.saleCount)} detail={`Moyenne : ${money(averageTicket)} · ${totals.refundCount} retour(s)`} />
      </section>
      {closures ? (
        <div className={`notice${closures.matches ? '' : ' error-notice'}`}>
          {closures.count === 0
            ? 'Aucune clôture Z sur cette période.'
            : closures.matches
              ? `✓ Totaux identiques à ceux des clôtures Z de la période (${closures.count}) : ${money(closures.netTtcMillimes)} TTC, ${money(closures.netTaxMillimes)} de TVA.`
              : `Écart avec les clôtures Z de la période (${closures.count}) : elles totalisent ${money(closures.netTtcMillimes)} TTC. Lancez la vérification dans « Conformité fiscale ».`}
        </div>
      ) : null}
      {report.outsideJournal.count > 0 ? (
        <div className="notice">
          {report.outsideJournal.count} vente(s) sans ticket fiscal, pour {money(report.outsideJournal.amountMillimes)}, ne sont pas comptées ici.
        </div>
      ) : null}
      {totals.uncostedHtMillimes !== 0 && totals.marginMillimes !== null ? (
        <div className="notice">
          La marge ne compte pas {money(totals.uncostedHtMillimes)} HT d’articles sans prix d’achat.
        </div>
      ) : null}
      <ReportTable
        title={`Ventes par ${GROUPS[groupBy].toLowerCase()} · ${title}`}
        fileName={`ventes-${groupBy}-${report.from}-${report.to}`}
        columns={columns}
        rows={rows}
        totals={['Total', ...(isProduct ? [null, null] : [totals.saleCount, totals.refundCount]), ...amounts(totals, comparison?.totals.netMillimes)]}
        empty="Aucune vente sur cette période."
      />
      {report.payments.length > 0 ? (
        <ReportTable
          title="Encaissements par mode de paiement"
          fileName={`encaissements-${report.from}-${report.to}`}
          columns={[{ header: 'Mode' }, { header: 'Net TTC', format: 'money' }]}
          rows={report.payments.map((payment) => [payment.label, dinars(payment.netMillimes)])}
          totals={['Total', dinars(totals.netMillimes)]}
          empty=""
        />
      ) : null}
    </>
  );
}

function RefundsTab({ report, title }: { report: RefundsReport; title: string }) {
  return (
    <ReportTable
      title={`Retours et annulations · ${title}`}
      fileName="retours"
      columns={[
        { header: 'Date', width: 17 },
        { header: 'Ticket', width: 11 },
        { header: 'Vente d’origine', width: 15 },
        { header: 'Caisse' },
        { header: 'Fait par' },
        { header: 'Client' },
        { header: 'Articles', width: 40 },
        { header: 'Motif' },
        { header: 'Montant TTC', format: 'money' },
      ]}
      rows={report.rows.map((row) => [
        dateTime(row.at),
        row.ticketNumber,
        row.originalTicketNumber,
        row.registerName,
        row.userName,
        row.customerName,
        row.items,
        row.reason,
        dinars(row.amountMillimes),
      ])}
      totals={['Total', null, null, null, null, null, null, null, dinars(report.totalMillimes)]}
      empty="Aucun retour sur cette période."
    />
  );
}

function VatTab({ report, title }: { report: VatReport; title: string }) {
  const columns: Column[] = [
    { header: 'Taux', format: 'percent' },
    { header: 'Ventes TTC', format: 'money' },
    { header: 'Rendu TTC', format: 'money' },
    { header: 'Base HT', format: 'money' },
    { header: 'TVA collectée', format: 'money' },
  ];
  const cells = (row: VatReport['totals'][number]): SheetCell[] => [
    row.rate,
    dinars(row.salesTtcMillimes),
    dinars(row.refundsTtcMillimes),
    dinars(row.htMillimes),
    dinars(row.taxMillimes),
  ];
  const sum = (key: 'salesTtcMillimes' | 'refundsTtcMillimes' | 'htMillimes' | 'taxMillimes') =>
    dinars(report.totals.reduce((total, row) => total + row[key], 0));
  const total = [sum('salesTtcMillimes'), sum('refundsTtcMillimes'), sum('htMillimes'), sum('taxMillimes')];
  return (
    <>
      <ReportTable
        title={`TVA par taux · ${title}`}
        fileName="tva-par-taux"
        columns={columns}
        rows={report.totals.map(cells)}
        totals={['Total', ...total]}
        empty="Aucune vente sur cette période."
      />
      {report.rows.length > 0 ? (
        <ReportTable
          title="Journal de TVA par jour"
          fileName="journal-tva"
          columns={[{ header: 'Jour', width: 12 }, ...columns]}
          rows={report.rows.map((row) => [dayLabel(row.day), ...cells(row)])}
          totals={['Total', null, ...total]}
          empty=""
        />
      ) : null}
    </>
  );
}

function StockTab({ report, title }: { report: StockValueReport; title: string }) {
  return (
    <>
      <section className="metric-row">
        <Metric label="Valeur au coût HT" value={money(report.totalCostMillimes)} detail="Coût moyen pondéré" />
        <Metric label="Valeur au prix de vente TTC" value={money(report.totalSaleMillimes)} detail="Prix de vente actuels" />
        <Metric label="Articles en stock" value={String(report.rows.length)} detail={`${report.withoutCost} sans coût connu`} />
      </section>
      <ReportTable
        title={title}
        fileName={`stock-${report.date ?? tunisDay()}`}
        columns={[
          { header: 'Article', width: 34 },
          { header: 'Code-barres', width: 17 },
          { header: 'Famille' },
          { header: 'Quantité', format: 'quantity' },
          { header: 'Unité', width: 9 },
          { header: 'Coût unitaire HT', format: 'money' },
          { header: 'Valeur au coût HT', format: 'money' },
          { header: 'Valeur de vente TTC', format: 'money' },
        ]}
        rows={report.rows.map((row) => [
          row.name,
          row.barcode,
          row.family,
          row.quantity,
          UNITS[row.unit],
          row.unitCost,
          dinars(row.costMillimes),
          dinars(row.saleMillimes),
        ])}
        totals={['Total', null, null, null, null, null, dinars(report.totalCostMillimes), dinars(report.totalSaleMillimes)]}
        empty="Aucun article en stock à cette date."
      />
    </>
  );
}

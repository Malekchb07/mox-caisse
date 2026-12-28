import { downloadXlsx, SheetCell, SheetColumn } from '../lib/xlsx';

const numberFormat = new Intl.NumberFormat('fr-FR', {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
export const formatAmount = (amount: number) => numberFormat.format(amount);
export const percent = (value: number | null) =>
  value === null ? '—' : `${value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;

export type Column = SheetColumn & {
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
export function ReportTable(props: {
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

/** Impression d'un rapport sur une feuille A4, sans menus ni filtres. */
export const ReportPrintStyle = () => (
  <style>{`@media print {
    @page { size: A4 landscape; margin: 10mm; }
    .sidebar, .topbar, .report-filters, .report-actions, .filter-tabs, .no-print { display: none !important; }
    .backoffice-shell { display: block; }
    .main-shell, .main-content { width: auto; margin: 0; padding: 0; }
    .panel, .metric-card { box-shadow: none; }
    .table-scroll { overflow: visible; }
    .report-table { white-space: normal; }
    .report-table th, .report-table td { height: auto; padding: 5px 6px; }
    .report-table tr { break-inside: avoid; }
  }`}</style>
);

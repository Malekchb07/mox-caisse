import type { SalesVatReport } from '@caisse/types';
import { useEffect, useState } from 'react';

import { dayLabel, PERIOD_PRESETS } from '../../lib/days';
import { getSalesVat } from '../../lib/selling-api';
import { formatTnd } from '../../lib/quantity';
import { PeriodFilter } from '../PeriodFilter';
import { ReportPrintStyle, ReportTable } from '../ReportTable';
import type { Shared } from './shared';

export function VatTab({ token, fail }: Shared) {
  const [period, setPeriod] = useState(PERIOD_PRESETS[3]!.period);
  const [report, setReport] = useState<SalesVatReport | null>(null);
  useEffect(() => {
    if (!period.from || !period.to) return;
    let current = true;
    getSalesVat(token, period).then((loaded) => {
      if (current) setReport(loaded);
    }, fail);
    return () => {
      current = false;
    };
  }, [fail, period, token]);
  const total = (key: 'invoicesBase' | 'invoicesVat' | 'creditsBase' | 'creditsVat' | 'netBase') =>
    report!.rows.reduce((sum, row) => sum + Math.round(row[key] * 1000), 0) / 1000;
  return (
    <>
      <ReportPrintStyle />
      <section className="panel report-filters">
        <h2>TVA des factures</h2>
        <p className="muted">Elle s’ajoute à la TVA des tickets de caisse, qui se lit dans « Rapports ».</p>
        <PeriodFilter value={period} onChange={setPeriod} />
      </section>
      {report ? (
        <>
          <ReportTable
            title={`TVA facturée · du ${dayLabel(report.from)} au ${dayLabel(report.to)}`}
            fileName={`tva-factures-${report.from}-${report.to}`}
            columns={[
              { header: 'Taux', width: 10 }, { header: 'Factures HT', format: 'money' }, { header: 'TVA factures', format: 'money' },
              { header: 'Avoirs HT', format: 'money' }, { header: 'TVA avoirs', format: 'money' },
              { header: 'Net HT', format: 'money' }, { header: 'TVA nette', format: 'money' },
            ]}
            rows={report.rows.map((row) => [`${row.rate} %`, row.invoicesBase, row.invoicesVat, row.creditsBase, row.creditsVat, row.netBase, row.netVat])}
            totals={['Total', total('invoicesBase'), total('invoicesVat'), total('creditsBase'), total('creditsVat'), total('netBase'), report.totalVat]}
            empty="Aucune facture sur la période."
          />
          <p className="notice">
            Timbre fiscal facturé : {formatTnd(report.stampDuty)}.
            {report.fromTickets ? ` ${report.fromTickets} pièce(s) tirée(s) d’un ticket ne figurent pas ici : leur TVA est déjà dans les clôtures de caisse.` : ''}
          </p>
        </>
      ) : null}
    </>
  );
}

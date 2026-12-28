import { SUPPLIER_PAYMENT_LABELS, SupplierSchedule } from '@caisse/types';
import { useEffect, useState } from 'react';

import { dayLabel } from '../../lib/days';
import { getSchedule } from '../../lib/purchases-api';
import { formatTnd } from '../../lib/quantity';
import { ReportPrintStyle, ReportTable } from '../ReportTable';
import type { Shared } from './shared';

const late = (days: number) => (days > 0 ? `${days} jour${days > 1 ? 's' : ''}` : null);

export function ScheduleTab({ token, fail }: Shared) {
  const [schedule, setSchedule] = useState<SupplierSchedule | null>(null);
  useEffect(() => {
    getSchedule(token).then(setSchedule, fail);
  }, [fail, token]);
  if (!schedule) return <p className="muted">Chargement…</p>;
  const { totals, invoices, instruments, today } = schedule;
  return (
    <>
      <ReportPrintStyle />
      <section className="metric-row">
        {[
          ['À payer', totals.open, `${invoices.length} facture(s)`],
          ['En retard', totals.overdue, 'Échéance dépassée'],
          ['Sous 7 jours', totals.next7Days, `${formatTnd(totals.next30Days)} sous 30 jours`],
          ['Chèques et traites', totals.instruments, 'Pas encore débités'],
        ].map(([label, amount, detail]) => (
          <article className="metric-card" key={label}>
            <span>{label}</span><strong>{formatTnd(Number(amount))}</strong><small>{detail}</small>
          </article>
        ))}
      </section>
      <div aria-busy="false">
        <ReportTable
          title={`Factures à payer au ${dayLabel(today)}`}
          fileName={`echeancier-${today}`}
          columns={[
            { header: 'Échéance', width: 12 }, { header: 'Fournisseur' }, { header: 'Facture', width: 16 }, { header: 'Pièce', width: 12 },
            { header: 'Total TTC', format: 'money' }, { header: 'Reste', format: 'money' }, { header: 'Retard', width: 12 },
          ]}
          rows={invoices.map((row) => [dayLabel(row.dueDay), row.supplier.name, row.supplierReference, row.reference, row.total, row.open, late(row.daysLate)])}
          totals={['Total', null, null, null, null, totals.open, null]}
          empty="Aucune facture à payer."
        />
        <ReportTable
          title="Chèques et traites à débiter"
          fileName={`cheques-traites-${today}`}
          columns={[
            { header: 'Échéance', width: 12 }, { header: 'Fournisseur' }, { header: 'Mode', width: 12 }, { header: 'Numéro', width: 16 },
            { header: 'Règlement', width: 12 }, { header: 'Montant', format: 'money' }, { header: 'Retard', width: 12 },
          ]}
          rows={instruments.map((row) => [dayLabel(row.dueDay), row.supplier.name, SUPPLIER_PAYMENT_LABELS[row.method], row.bankReference, row.reference, row.amount, late(row.daysLate)])}
          totals={['Total', null, null, null, null, totals.instruments, null]}
          empty="Aucun chèque ni traite en attente."
        />
      </div>
    </>
  );
}

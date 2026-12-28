import { CustomerSchedule, SUPPLIER_PAYMENT_LABELS } from '@caisse/types';
import { useEffect, useState } from 'react';

import { dayLabel } from '../../lib/days';
import { formatTnd } from '../../lib/quantity';
import { getCustomerSchedule } from '../../lib/selling-api';
import { ReportPrintStyle, ReportTable } from '../ReportTable';
import type { Shared } from './shared';

const late = (days: number) => (days > 0 ? `${days} jour${days > 1 ? 's' : ''}` : null);

export function ScheduleTab({ token, fail }: Shared) {
  const [schedule, setSchedule] = useState<CustomerSchedule | null>(null);
  useEffect(() => {
    getCustomerSchedule(token).then(setSchedule, fail);
  }, [fail, token]);
  if (!schedule) return <p className="muted">Chargement…</p>;
  const { totals, documents, instruments, today } = schedule;
  return (
    <>
      <ReportPrintStyle />
      <section className="metric-row">
        {[
          ['À encaisser', totals.open, `${documents.length} pièce(s)`],
          ['En retard', totals.overdue, 'Échéance dépassée'],
          ['Sous 7 jours', totals.next7Days, `${formatTnd(totals.next30Days)} sous 30 jours`],
          ['Chèques et traites', totals.instruments, 'Pas encore encaissés'],
        ].map(([label, amount, detail]) => (
          <article className="metric-card" key={label}>
            <span>{label}</span><strong>{formatTnd(Number(amount))}</strong><small>{detail}</small>
          </article>
        ))}
      </section>
      <ReportTable
        title={`Sommes à encaisser au ${dayLabel(today)}`}
        fileName={`echeancier-clients-${today}`}
        columns={[
          { header: 'Échéance', width: 12 }, { header: 'Client' }, { header: 'Téléphone', width: 14 }, { header: 'Pièce', width: 16 },
          { header: 'Montant', format: 'money' }, { header: 'Reste', format: 'money' }, { header: 'Retard', width: 12 },
        ]}
        rows={documents.map((row) => [dayLabel(row.dueDay), row.customer.name, row.customer.phone, row.reference, row.total, row.open, late(row.daysLate)])}
        totals={['Total', null, null, null, null, totals.open, null]}
        empty="Aucune somme à encaisser."
      />
      <ReportTable
        title="Chèques et traites à encaisser"
        fileName={`cheques-traites-clients-${today}`}
        columns={[
          { header: 'Échéance', width: 12 }, { header: 'Client' }, { header: 'Mode', width: 12 }, { header: 'Numéro', width: 16 },
          { header: 'Banque', width: 16 }, { header: 'Règlement', width: 12 }, { header: 'Montant', format: 'money' }, { header: 'Retard', width: 12 },
        ]}
        rows={instruments.map((row) => [dayLabel(row.dueDay), row.customer.name, SUPPLIER_PAYMENT_LABELS[row.method], row.bankReference, row.bankName, row.reference, row.amount, late(row.daysLate)])}
        totals={['Total', null, null, null, null, null, totals.instruments, null]}
        empty="Aucun chèque ni traite en attente."
      />
    </>
  );
}

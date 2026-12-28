import {
  CustomerAccountView,
  LoyaltyProgram,
  SUBSCRIPTION_STATE_LABELS,
  SubscriptionView,
  VOUCHER_KIND_LABELS,
  VOUCHER_STATE_LABELS,
  VoucherView,
} from '@caisse/types';

import type { Product } from '../../lib/api';
import { dayLabel } from '../../lib/days';
import { addVisit, cancelVisit, cancelVoucher } from '../../lib/loyalty-api';
import { formatTnd, newId } from '../../lib/quantity';
import { PrintVoucher } from '../PrintCode';

export type Shared = {
  token: string;
  shop: string;
  /** Le comptable consulte sans rien modifier. */
  canEdit: boolean;
  isOwner: boolean;
  program: LoyaltyProgram;
  setProgram: (program: LoyaltyProgram) => void;
  customers: CustomerAccountView[];
  products: Product[];
  saving: boolean;
  run: <T>(action: () => Promise<T>, success: string) => Promise<T | null>;
  fail: (error: unknown) => void;
};

/** Date d'un instant, à Tunis. */
export const dateOf = (iso: string) =>
  new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Africa/Tunis' });

export function VoucherTable(props: Shared & { vouchers: VoucherView[]; onChange: () => void; withCustomer?: boolean }) {
  const cancel = async (voucher: VoucherView) => {
    if (!window.confirm(`Annuler le bon ${voucher.code} ? Il ne pourra plus servir.`)) return;
    if (await props.run(() => cancelVoucher(props.token, voucher.id), 'Bon annulé.')) props.onChange();
  };
  if (props.vouchers.length === 0) return <p className="empty-state">Aucun bon.</p>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Code</th><th>Nature</th>{props.withCustomer ? <th>Client</th> : null}<th>Créé le</th><th>Valable jusqu’au</th>
            <th className="number">Montant</th><th className="number">Reste</th><th>État</th><th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {props.vouchers.map((voucher) => (
            <tr key={voucher.id}>
              <td>{voucher.code}</td>
              <td>{VOUCHER_KIND_LABELS[voucher.kind]}{voucher.note ? <><br /><small className="muted">{voucher.note}</small></> : null}</td>
              {props.withCustomer ? <td>{voucher.customer?.name ?? 'Au porteur'}</td> : null}
              <td>{dateOf(voucher.createdAt)}<br /><small className="muted">{voucher.createdByName}</small></td>
              <td>{voucher.expiresDay ? dayLabel(voucher.expiresDay) : 'Sans fin'}</td>
              <td className="number">{formatTnd(voucher.amount)}</td>
              <td className="number">{formatTnd(voucher.balance)}</td>
              <td>{VOUCHER_STATE_LABELS[voucher.state]}</td>
              <td>
                {voucher.state === 'open' ? <PrintVoucher voucher={voucher} shop={props.shop} /> : null}
                {props.canEdit && voucher.state === 'open' && voucher.kind !== 'credit' && voucher.balance === voucher.amount ? (
                  <button type="button" className="text-button" disabled={props.saving} onClick={() => void cancel(voucher)}>Annuler</button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SubscriptionTable(props: Shared & {
  subscriptions: SubscriptionView[];
  onChange: () => void;
  onAssign?: (subscription: SubscriptionView) => void;
}) {
  const { token, run } = props;
  const visit = async (row: SubscriptionView) => {
    if (await run(() => addVisit(token, row.id, newId()), 'Passage enregistré.')) props.onChange();
  };
  const undo = async (row: SubscriptionView) => {
    if (!window.confirm('Annuler le dernier passage ?')) return;
    if (await run(() => cancelVisit(token, row.id), 'Passage annulé.')) props.onChange();
  };
  if (props.subscriptions.length === 0) return <p className="empty-state">Aucun abonnement.</p>;
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Abonnement</th>{props.onAssign ? <th>Client</th> : null}<th>Période</th>
            <th>Passages</th><th className="number">Remise</th><th>État</th><th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {props.subscriptions.map((row) => (
            <tr key={row.id}>
              <td>{row.name}</td>
              {props.onAssign ? <td>{row.customer?.name ?? <strong>À attribuer</strong>}</td> : null}
              <td>{dayLabel(row.startDay)} au {dayLabel(row.endDay)}</td>
              <td>{row.uses === null ? `${row.used}, sans limite` : `${row.used} sur ${row.uses}`}</td>
              <td className="number">{row.discountRate === null ? '—' : `${row.discountRate} %`}</td>
              <td>{SUBSCRIPTION_STATE_LABELS[row.state]}</td>
              <td>
                {props.canEdit && row.state === 'active' ? <button type="button" className="text-button" disabled={props.saving} onClick={() => void visit(row)}>Noter un passage</button> : null}
                {props.canEdit && row.used > 0 && (row.state === 'active' || row.state === 'used') ? <button type="button" className="text-button" disabled={props.saving} onClick={() => void undo(row)}>Annuler le dernier</button> : null}
                {props.canEdit && props.onAssign && !row.customer && row.state !== 'cancelled' ? <button type="button" className="text-button" onClick={() => props.onAssign!(row)}>Attribuer</button> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

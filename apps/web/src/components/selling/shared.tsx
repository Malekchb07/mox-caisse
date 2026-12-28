import type { CustomerAccountView } from '@caisse/types';

import type { Product } from '../../lib/api';
import type { Warehouse } from '../../lib/stock-api';

export type Shared = {
  token: string;
  /** Le comptable consulte sans rien modifier. */
  canEdit: boolean;
  customers: CustomerAccountView[];
  products: Product[];
  warehouses: Warehouse[];
  saving: boolean;
  /** Exécute une action, affiche son résultat et recharge les clients. */
  run: <T>(action: () => Promise<T>, success: string) => Promise<T | null>;
  fail: (error: unknown) => void;
};
/** Ticket de caisse à facturer, envoyé par la page « Ventes ». */
export type TicketToInvoice = {
  saleId: string;
  number: string;
  amount: number;
  customerId: number | null;
};

export function CustomerSelect(props: {
  customers: CustomerAccountView[];
  value: number | '';
  onChange: (id: number | '') => void;
  all?: string;
  disabled?: boolean;
}) {
  return (
    <select
      required={props.all === undefined}
      disabled={props.disabled}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value ? Number(event.target.value) : '')}
    >
      <option value="">{props.all ?? 'Sélectionner'}</option>
      {props.customers
        .filter((customer) => customer.isActive || props.all !== undefined || customer.id === props.value)
        .map((customer) => (
          <option key={customer.id} value={customer.id}>{customer.name}</option>
        ))}
    </select>
  );
}

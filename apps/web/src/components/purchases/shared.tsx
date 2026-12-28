import { SUPPLIER_PAYMENT_LABELS, SupplierPaymentMethod, SupplierView } from '@caisse/types';

import type { Product } from '../../lib/api';
import type { Warehouse } from '../../lib/stock-api';

export type Shared = {
  token: string;
  /** Le comptable consulte sans rien modifier. */
  canEdit: boolean;
  suppliers: SupplierView[];
  products: Product[];
  warehouses: Warehouse[];
  saving: boolean;
  /** Exécute une action, affiche son résultat et recharge les fournisseurs. */
  run: <T>(action: () => Promise<T>, success: string) => Promise<T | null>;
  fail: (error: unknown) => void;
};

export const VAT_RATES = [0, 7, 13, 19];
export const isCash = (method: SupplierPaymentMethod) => method === 'safe' || method === 'drawer';
export const hasDueDay = (method: SupplierPaymentMethod) => method === 'check' || method === 'bill';

export function SupplierSelect(props: {
  suppliers: SupplierView[];
  value: string;
  onChange: (id: string) => void;
  all?: string;
  disabled?: boolean;
}) {
  return (
    <select
      required={props.all === undefined}
      disabled={props.disabled}
      value={props.value}
      onChange={(event) => props.onChange(event.target.value)}
    >
      <option value="">{props.all ?? 'Sélectionner'}</option>
      {props.suppliers
        .filter((supplier) => supplier.isActive || props.all !== undefined || supplier.id === props.value)
        .map((supplier) => (
          <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
        ))}
    </select>
  );
}

export function MethodSelect(props: {
  value: SupplierPaymentMethod;
  onChange: (method: SupplierPaymentMethod) => void;
}) {
  return (
    <select value={props.value} onChange={(event) => props.onChange(event.target.value as SupplierPaymentMethod)}>
      {Object.entries(SUPPLIER_PAYMENT_LABELS).map(([value, label]) => (
        <option key={value} value={value}>{label}</option>
      ))}
    </select>
  );
}

export function StatusPill({ status }: { status: 'draft' | 'validated' | 'active' | 'cancelled' }) {
  if (status === 'cancelled') return <span className="status-pill status-cancelled">Annulé</span>;
  if (status === 'draft') return <span className="status-pill status-pending">Brouillon</span>;
  return <span className="status-pill status-completed">Validé</span>;
}

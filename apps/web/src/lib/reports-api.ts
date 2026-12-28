import type {
  RefundsReport,
  ReportBasis,
  ReportComparison,
  SalesReport,
  SalesReportGroup,
  StockValueReport,
  VatReport,
} from '@caisse/types';

import { apiRequest } from './api';

export type ReportFilters = { from: string; to: string; basis: ReportBasis; registerId: string };

const get = <T>(token: string, path: string, query: Record<string, string>) => {
  const filled = Object.entries(query).filter(([, value]) => value !== '');
  return apiRequest<T>(`/reports/${path}?${new URLSearchParams(filled)}`, token);
};

export const getSalesReport = (
  token: string,
  filters: ReportFilters,
  groupBy: SalesReportGroup,
  compare: ReportComparison | '',
) => get<SalesReport>(token, 'sales', { ...filters, groupBy, compare });
export const getRefundsReport = (token: string, filters: ReportFilters) =>
  get<RefundsReport>(token, 'refunds', filters);
export const getVatReport = (token: string, filters: ReportFilters) =>
  get<VatReport>(token, 'vat', filters);
export const getStockReport = (token: string, date: string, warehouseId: string) =>
  get<StockValueReport>(token, 'stock', { date, warehouseId });

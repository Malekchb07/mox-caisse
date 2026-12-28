import type { Client, Product, SaleRecord } from '../types';

export type RootStackParamList = {
  Login: undefined;
  Main: undefined;
};

export type MainTabParamList = {
  POS: undefined;
  Kitchen: undefined;
  Backoffice: undefined;
  ProductsStack: undefined;
  SalesStack: undefined;
  Orders: undefined;
  Reports: undefined;
  ClientsStack: undefined;
  Settings: undefined;
};

export type ProductsStackParamList = {
  ProductsList: undefined;
  ProductForm: { product?: Product } | undefined;
};

export type SalesStackParamList = {
  SalesHistory: undefined;
  SaleDetail: { sale: SaleRecord };
};

export type ClientsStackParamList = {
  ClientsList: undefined;
  ClientForm: { client?: Client } | undefined;
};

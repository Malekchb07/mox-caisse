import { createContext, ReactNode, useCallback, useContext, useMemo, useState } from 'react';

import { seedClients, seedHistory, seedProducts, seedTables } from '../data/mockData';
import type { Client, DiningTable, KitchenTicket, KitchenTicketStatus, Product, SaleItem, SaleRecord } from '../types';

type DataContextValue = {
  products: Product[];
  addProduct: (product: Omit<Product, 'id'>) => void;
  updateProduct: (product: Product) => void;
  deleteProduct: (id: number) => void;

  sales: SaleRecord[];
  addSale: (sale: SaleRecord) => void;
  refundSale: (id: number) => void;
  markSaleSynced: (id: number) => void;

  clients: Client[];
  addClient: (client: Omit<Client, 'id' | 'totalSpent'>) => void;
  updateClient: (client: Client) => void;
  deleteClient: (id: number) => void;

  tables: DiningTable[];
  occupyTable: (tableId: number) => void;
  freeTable: (tableId: number) => void;

  kitchenTickets: KitchenTicket[];
  sendKitchenTicket: (tableLabel: string, items: SaleItem[]) => void;
  updateKitchenTicketStatus: (ticketId: number, status: KitchenTicketStatus) => void;
};

const DataContext = createContext<DataContextValue | undefined>(undefined);

export function DataProvider({ children }: { children: ReactNode }) {
  const [products, setProducts] = useState<Product[]>(seedProducts);
  const [sales, setSales] = useState<SaleRecord[]>(seedHistory);
  const [clients, setClients] = useState<Client[]>(seedClients);
  const [tables, setTables] = useState<DiningTable[]>(seedTables);
  const [kitchenTickets, setKitchenTickets] = useState<KitchenTicket[]>([]);

  const addProduct = (product: Omit<Product, 'id'>) => {
    setProducts((current) => [...current, { ...product, id: Date.now() }]);
  };

  const updateProduct = (product: Product) => {
    setProducts((current) => current.map((item) => (item.id === product.id ? product : item)));
  };

  const deleteProduct = (id: number) => {
    setProducts((current) => current.filter((item) => item.id !== id));
  };

  const addSale = (sale: SaleRecord) => {
    setSales((current) => [sale, ...current]);
    setProducts((current) =>
      current.map((product) => {
        const sold = sale.items.find((item) => item.productId === product.id);
        return sold && typeof product.stock === 'number'
          ? { ...product, stock: Math.max(0, product.stock - sold.qty) }
          : product;
      }),
    );
    if (sale.clientId != null) {
      setClients((current) =>
        current.map((client) =>
          client.id === sale.clientId ? { ...client, totalSpent: client.totalSpent + sale.total } : client,
        ),
      );
    }
  };

  const refundSale = useCallback((id: number) => {
    const sale = sales.find((item) => item.id === id);
    if (!sale || sale.status === 'refunded') return;

    setSales((current) => current.map((item) => (item.id === id ? { ...item, status: 'refunded' } : item)));
    setProducts((current) =>
      current.map((product) => {
        const sold = sale.items.find((item) => item.productId === product.id);
        return sold && typeof product.stock === 'number' ? { ...product, stock: product.stock + sold.qty } : product;
      }),
    );
    if (sale.clientId != null) {
      setClients((current) =>
        current.map((client) =>
          client.id === sale.clientId
            ? { ...client, totalSpent: Math.max(0, client.totalSpent - sale.total) }
            : client,
        ),
      );
    }
  }, [sales]);

  const markSaleSynced = (id: number) => {
    setSales((current) => current.map((sale) => (sale.id === id ? { ...sale, synced: true } : sale)));
  };

  const addClient = (client: Omit<Client, 'id' | 'totalSpent'>) => {
    setClients((current) => [...current, { ...client, id: Date.now(), totalSpent: 0 }]);
  };

  const updateClient = (client: Client) => {
    setClients((current) => current.map((item) => (item.id === client.id ? client : item)));
  };

  const deleteClient = (id: number) => {
    setClients((current) => current.filter((item) => item.id !== id));
  };

  const occupyTable = (tableId: number) => {
    setTables((current) =>
      current.map((table) => (table.id === tableId ? { ...table, status: 'occupied' } : table)),
    );
  };

  const freeTable = (tableId: number) => {
    setTables((current) => current.map((table) => (table.id === tableId ? { ...table, status: 'free' } : table)));
  };

  const sendKitchenTicket = (tableLabel: string, items: SaleItem[]) => {
    setKitchenTickets((current) => [
      {
        id: Date.now(),
        tableLabel,
        items,
        status: 'sent',
        createdAt: new Date().toISOString(),
      },
      ...current,
    ]);
  };

  const updateKitchenTicketStatus = (ticketId: number, status: KitchenTicketStatus) => {
    setKitchenTickets((current) =>
      current.map((ticket) => (ticket.id === ticketId ? { ...ticket, status } : ticket)),
    );
  };

  const value = useMemo(
    () => ({
      products,
      addProduct,
      updateProduct,
      deleteProduct,
      sales,
      addSale,
      refundSale,
      markSaleSynced,
      clients,
      addClient,
      updateClient,
      deleteClient,
      tables,
      occupyTable,
      freeTable,
      kitchenTickets,
      sendKitchenTicket,
      updateKitchenTicketStatus,
    }),
    [products, sales, clients, tables, kitchenTickets, refundSale],
  );

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used within a DataProvider');
  return ctx;
}

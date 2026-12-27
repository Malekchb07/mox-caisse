import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import * as Network from 'expo-network';

import {
  createProduct as createProductRequest,
  createClient as createClientRequest,
  deleteProduct as deleteProductRequest,
  deleteProductImage as deleteProductImageRequest,
  deleteClient as deleteClientRequest,
  adjustProductStock,
  getInventoryAlerts,
  getClients,
  getSales,
  getDiningTables,
  getKitchenTickets,
  openHospitalityOrder as openHospitalityOrderRequest,
  updateHospitalityOrderItems as updateHospitalityOrderItemsRequest,
  sendHospitalityOrderToKitchen,
  updateKitchenTicket as updateKitchenTicketRequest,
  closeHospitalityOrder as closeHospitalityOrderRequest,
  cancelHospitalityOrder as cancelHospitalityOrderRequest,
  refundSale as refundSaleRequest,
  getProducts,
  getStockMovements as getStockMovementsRequest,
  toSaleRecord,
  updateProduct as updateProductRequest,
  updateClient as updateClientRequest,
  uploadProductImage as uploadProductImageRequest,
  type ProductPayload,
  type StockAdjustmentPayload,
  type StockMovement,
} from '../../lib/api';
import {
  listLocalSales,
  listLocalProducts,
  listPendingLocalSales,
  removeLocalProduct,
  replaceLocalProducts,
  saveLocalSale,
  upsertLocalProduct,
  type SaleScope,
} from '../data/localSalesRepository';
import type {
  Client,
  DiningTable,
  KitchenTicket,
  KitchenTicketStatus,
  Product,
  SaleRecord,
} from '../types';
import { round3 } from '../utils/format';
import { useAuth } from './AuthContext';
import { syncSale } from '../utils/sales';

type DataContextValue = {
  products: Product[];
  productsLoading: boolean;
  productsError: string | null;
  stockAlerts: Product[];
  stockAlertsError: string | null;
  refreshProducts: () => Promise<void>;
  addProduct: (product: ProductPayload) => Promise<Product>;
  updateProduct: (product: Product) => Promise<Product>;
  adjustStock: (productId: number, adjustment: StockAdjustmentPayload) => Promise<Product>;
  getStockMovements: (productId?: number) => Promise<StockMovement[]>;
  deleteProduct: (id: number) => Promise<void>;
  uploadProductImage: (
    id: number,
    image: { uri: string; fileName?: string | null; mimeType?: string | null },
  ) => Promise<void>;
  deleteProductImage: (id: number) => Promise<void>;

  sales: SaleRecord[];
  salesLoading: boolean;
  salesError: string | null;
  refreshSales: () => Promise<void>;
  addSale: (sale: SaleRecord) => Promise<SaleRecord>;
  syncPendingSales: () => Promise<{ synced: number; conflicts: number; failed: number }>;
  approvePriceConflict: (id: string) => Promise<boolean>;
  refundSale: (id: string, reason: string) => Promise<SaleRecord>;

  clients: Client[];
  clientsLoading: boolean;
  clientsError: string | null;
  refreshClients: () => Promise<void>;
  addClient: (client: Omit<Client, 'id' | 'totalSpent' | 'purchaseCount'>) => Promise<Client>;
  updateClient: (client: Client) => Promise<Client>;
  deleteClient: (id: number) => Promise<void>;

  tables: DiningTable[];
  hospitalityLoading: boolean;
  hospitalityError: string | null;
  refreshHospitality: () => Promise<void>;
  updateHospitalityOrderItems: (
    tableId: string,
    items: Array<{ productId: number; quantity: number }>,
  ) => Promise<void>;
  cancelHospitalityOrder: (orderId: string) => Promise<void>;
  kitchenTickets: KitchenTicket[];
  sendKitchenTicket: (orderId: string) => Promise<void>;
  updateKitchenTicketStatus: (ticketId: string, status: KitchenTicketStatus) => Promise<void>;
  closeHospitalityOrder: (
    orderId: string,
    paymentMethod: 'cash' | 'card' | 'mobile',
  ) => Promise<SaleRecord>;
};

type SaleSyncSummary = { synced: number; conflicts: number; failed: number };

const DataContext = createContext<DataContextValue | undefined>(undefined);

function applyPendingStock(products: Product[], sales: SaleRecord[]): Product[] {
  const quantities = new Map<number, number>();
  sales
    .filter((sale) => sale.syncState !== 'synced' && sale.status === 'completed')
    .forEach((sale) =>
      sale.items.forEach((item) => {
        if (item.productId === null) return;
        quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.qty);
      }),
    );

  return products.map((product) => {
    const pendingQuantity = quantities.get(product.id);
    return pendingQuantity && typeof product.stock === 'number'
      ? { ...product, stock: Math.max(0, round3(product.stock - pendingQuantity)) }
      : product;
  });
}

function findStockAlerts(products: Product[]): Product[] {
  return products.filter(
    (product) =>
      typeof product.stock === 'number' && product.stock <= (product.lowStockThreshold ?? 5),
  );
}

export function DataProvider({ children }: { children: ReactNode }) {
  const { token, workspace } = useAuth();
  const saleScope = useMemo<SaleScope | null>(
    () => (workspace ? { companyId: workspace.company.id, branchId: workspace.branch.id } : null),
    [workspace?.branch.id, workspace?.company.id],
  );
  const saleSyncInProgress = useRef(new Map<string, Promise<SaleSyncSummary>>());
  const productsRefreshSequence = useRef(0);
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productsError, setProductsError] = useState<string | null>(null);
  const [stockAlerts, setStockAlerts] = useState<Product[]>([]);
  const [stockAlertsError, setStockAlertsError] = useState<string | null>(null);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [salesLoading, setSalesLoading] = useState(false);
  const [salesError, setSalesError] = useState<string | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [clientsLoading, setClientsLoading] = useState(false);
  const [clientsError, setClientsError] = useState<string | null>(null);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [hospitalityLoading, setHospitalityLoading] = useState(false);
  const [hospitalityError, setHospitalityError] = useState<string | null>(null);
  const [kitchenTickets, setKitchenTickets] = useState<KitchenTicket[]>([]);
  const hospitalityRefreshSequence = useRef(0);

  const refreshProducts = useCallback(async () => {
    const refreshSequence = ++productsRefreshSequence.current;
    if (!token || !saleScope) {
      setProducts([]);
      setStockAlerts([]);
      setProductsError(null);
      setStockAlertsError(null);
      setProductsLoading(false);
      return;
    }

    setProductsLoading(true);
    setProductsError(null);
    try {
      const currentProducts = await getProducts(token);
      const localSales = await listLocalSales(saleScope);
      if (refreshSequence !== productsRefreshSequence.current) return;
      const hydratedProducts = applyPendingStock(currentProducts, localSales);
      setProducts(hydratedProducts);
      try {
        const serverAlerts = await getInventoryAlerts(token);
        if (refreshSequence !== productsRefreshSequence.current) return;
        const localAlerts = findStockAlerts(hydratedProducts);
        const combinedAlerts = new Map(
          [...serverAlerts, ...localAlerts].map((product) => [product.id, product]),
        );
        setStockAlerts([...combinedAlerts.values()]);
        setStockAlertsError(null);
      } catch (error) {
        if (refreshSequence !== productsRefreshSequence.current) return;
        setStockAlerts(findStockAlerts(hydratedProducts));
        setStockAlertsError(
          error instanceof Error ? error.message : 'Impossible de charger les alertes de stock.',
        );
      }
      try {
        await replaceLocalProducts(saleScope.companyId, currentProducts);
      } catch (error) {
        if (refreshSequence !== productsRefreshSequence.current) return;
        setProductsError(
          `Catalogue chargé, mais cache hors ligne non actualisé : ${
            error instanceof Error ? error.message : 'erreur de stockage local.'
          }`,
        );
      }
    } catch (error) {
      if (refreshSequence !== productsRefreshSequence.current) return;
      const networkError =
        error instanceof Error ? error.message : 'Impossible de charger les produits.';
      try {
        const cachedProducts = await listLocalProducts(saleScope.companyId);
        const localSales = await listLocalSales(saleScope);
        if (refreshSequence !== productsRefreshSequence.current) return;
        const hydratedProducts = applyPendingStock(cachedProducts, localSales);
        setProducts(hydratedProducts);
        setStockAlerts(findStockAlerts(hydratedProducts));
        setStockAlertsError(`${networkError} Alertes calculées depuis le catalogue hors ligne.`);
        setProductsError(`${networkError} Catalogue local utilisé.`);
      } catch (cacheError) {
        if (refreshSequence !== productsRefreshSequence.current) return;
        setProducts([]);
        setStockAlerts([]);
        setStockAlertsError(
          cacheError instanceof Error ? cacheError.message : 'Cache d’alertes indisponible.',
        );
        setProductsError(
          `${networkError} Cache local indisponible : ${
            cacheError instanceof Error ? cacheError.message : 'erreur de lecture.'
          }`,
        );
      }
    } finally {
      if (refreshSequence === productsRefreshSequence.current) setProductsLoading(false);
    }
  }, [token, saleScope]);

  useEffect(() => {
    void refreshProducts();
  }, [refreshProducts]);

  const refreshSales = useCallback(async () => {
    if (!token || !saleScope) {
      setSales([]);
      setSalesError(null);
      setSalesLoading(false);
      return;
    }

    setSalesLoading(true);
    setSalesError(null);
    try {
      const localSales = await listLocalSales(saleScope);
      setSales(localSales);
      const localById = new Map(localSales.map((sale) => [sale.id, sale]));
      const serverSales = (await getSales(token)).map((sale) => toSaleRecord(sale));
      for (const sale of serverSales) {
        const existing = localById.get(sale.id);
        if (existing && existing.syncState !== 'synced') continue;
        await saveLocalSale(sale, saleScope, 'synced');
      }
      setSales(await listLocalSales(saleScope));
    } catch (error) {
      setSalesError(error instanceof Error ? error.message : 'Impossible de charger les ventes.');
    } finally {
      setSalesLoading(false);
    }
  }, [token, saleScope]);

  useEffect(() => {
    void refreshSales();
  }, [refreshSales]);

  const refreshClients = useCallback(async () => {
    if (!token || !saleScope) {
      setClients([]);
      setClientsError(null);
      setClientsLoading(false);
      return;
    }

    setClients([]);
    setClientsLoading(true);
    setClientsError(null);
    try {
      setClients(await getClients(token));
    } catch (error) {
      setClients([]);
      setClientsError(
        error instanceof Error ? error.message : 'Impossible de charger les clients.',
      );
    } finally {
      setClientsLoading(false);
    }
  }, [token, saleScope]);

  useEffect(() => {
    void refreshClients();
  }, [refreshClients]);

  const refreshHospitality = useCallback(async () => {
    if (!token || !workspace) {
      setTables([]);
      setKitchenTickets([]);
      setHospitalityError(null);
      setHospitalityLoading(false);
      return;
    }

    const refreshSequence = ++hospitalityRefreshSequence.current;
    const roleCodes = workspace.user.roles;
    const canManageFloor = roleCodes.some((role) =>
      ['waiter', 'cashier', 'manager', 'owner'].includes(role),
    );
    const canUseKitchen = roleCodes.some((role) =>
      ['kitchen', 'waiter', 'manager', 'owner'].includes(role),
    );

    setHospitalityLoading(true);
    setHospitalityError(null);
    try {
      const [nextTables, nextTickets] = await Promise.all([
        canManageFloor ? getDiningTables(token) : Promise.resolve([]),
        canUseKitchen ? getKitchenTickets(token) : Promise.resolve([]),
      ]);
      if (refreshSequence !== hospitalityRefreshSequence.current) return;
      setTables(nextTables);
      setKitchenTickets(nextTickets);
    } catch (error) {
      if (refreshSequence !== hospitalityRefreshSequence.current) return;
      setHospitalityError(
        error instanceof Error ? error.message : 'Impossible de charger les commandes de salle.',
      );
    } finally {
      if (refreshSequence === hospitalityRefreshSequence.current) setHospitalityLoading(false);
    }
  }, [token, workspace]);

  useEffect(() => {
    void refreshHospitality();
    const timer = setInterval(() => void refreshHospitality(), 10000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshHospitality();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [refreshHospitality]);

  const addProduct = async (product: ProductPayload) => {
    const saved = await createProductRequest(product, token);
    productsRefreshSequence.current += 1;
    setProductsLoading(false);
    setProducts((current) => [...current, saved]);
    setStockAlerts((current) => findStockAlerts([...current, saved]));
    if (workspace) {
      try {
        await upsertLocalProduct(workspace.company.id, saved);
      } catch (error) {
        setProductsError(
          `Produit enregistré au serveur, mais non disponible hors ligne : ${
            error instanceof Error ? error.message : 'erreur de stockage local.'
          }`,
        );
      }
    }
    return saved;
  };

  const updateProduct = async (product: Product) => {
    const saved = await updateProductRequest(
      product.id,
      {
        name: product.name,
        price: product.price,
        barcode: product.barcode,
        category: product.category,
        lowStockThreshold: product.lowStockThreshold,
        taxRate: product.taxRate,
        unit: product.unit,
      },
      token,
    );
    productsRefreshSequence.current += 1;
    setProductsLoading(false);
    setProducts((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    setStockAlerts((current) =>
      findStockAlerts([...current.filter((item) => item.id !== saved.id), saved]),
    );
    if (workspace) {
      try {
        await upsertLocalProduct(workspace.company.id, saved);
      } catch (error) {
        setProductsError(
          `Produit modifié au serveur, mais cache hors ligne non actualisé : ${
            error instanceof Error ? error.message : 'erreur de stockage local.'
          }`,
        );
      }
    }
    return saved;
  };

  const adjustStock = async (productId: number, adjustment: StockAdjustmentPayload) => {
    if (!token) throw new Error('Une session valide est requise pour ajuster le stock.');
    const saved = await adjustProductStock(productId, adjustment, token);
    productsRefreshSequence.current += 1;
    setProductsLoading(false);
    setProducts((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    setStockAlerts((current) =>
      findStockAlerts([...current.filter((item) => item.id !== saved.id), saved]),
    );
    if (workspace) {
      try {
        await upsertLocalProduct(workspace.company.id, saved);
      } catch (error) {
        setProductsError(
          `Stock mis à jour au serveur, mais cache hors ligne non actualisé : ${
            error instanceof Error ? error.message : 'erreur de stockage local.'
          }`,
        );
      }
    }
    return saved;
  };

  const getStockMovements = useCallback(
    (productId?: number) => {
      if (!token) throw new Error('Une session valide est requise pour consulter les mouvements.');
      return getStockMovementsRequest(token, productId);
    },
    [token],
  );

  const deleteProduct = async (id: number) => {
    await deleteProductRequest(id, token);
    productsRefreshSequence.current += 1;
    setProductsLoading(false);
    setProducts((current) => current.filter((item) => item.id !== id));
    setStockAlerts((current) => current.filter((item) => item.id !== id));
    if (workspace) {
      try {
        await removeLocalProduct(workspace.company.id, id);
      } catch (error) {
        setProductsError(
          `Produit supprimé au serveur, mais cache hors ligne non actualisé : ${
            error instanceof Error ? error.message : 'erreur de stockage local.'
          }`,
        );
      }
    }
  };

  const uploadProductImage = async (
    id: number,
    image: { uri: string; fileName?: string | null; mimeType?: string | null },
  ) => {
    const saved = await uploadProductImageRequest(id, image, token);
    productsRefreshSequence.current += 1;
    setProductsLoading(false);
    setProducts((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    if (workspace) await upsertLocalProduct(workspace.company.id, saved);
  };

  const deleteProductImage = async (id: number) => {
    const saved = await deleteProductImageRequest(id, token);
    productsRefreshSequence.current += 1;
    setProductsLoading(false);
    setProducts((current) => current.map((item) => (item.id === saved.id ? saved : item)));
    if (workspace) await upsertLocalProduct(workspace.company.id, saved);
  };

  const syncPendingSales = useCallback(async () => {
    if (!token || !saleScope) {
      return { synced: 0, conflicts: 0, failed: 0 };
    }
    const syncKey = JSON.stringify([saleScope.companyId, saleScope.branchId, token]);
    const activeSync = saleSyncInProgress.current.get(syncKey);
    if (activeSync) return activeSync;

    const syncOperation = (async (): Promise<SaleSyncSummary> => {
      let synced = 0;
      let conflicts = 0;
      let failed = 0;
      const pendingSales = await listPendingLocalSales(saleScope);
      for (const sale of pendingSales) {
        const result = await syncSale(sale, { token });
        try {
          if (result.sale) {
            const saved = await saveLocalSale(result.sale, saleScope, 'synced', undefined, true);
            setSales((current) => current.map((item) => (item.id === saved.id ? saved : item)));
            synced += 1;
            continue;
          }

          const state = result.priceConflict || !result.retryable ? 'conflict' : 'pending';
          const saved = await saveLocalSale(
            { ...sale, priceConflict: result.priceConflict },
            saleScope,
            state,
            result.error ?? undefined,
          );
          setSales((current) => current.map((item) => (item.id === saved.id ? saved : item)));
          if (result.priceConflict) conflicts += 1;
          else failed += 1;
        } catch (error) {
          setSalesError(
            error instanceof Error
              ? `La vente est conservée localement, mais son état de synchronisation n’a pas pu être actualisé : ${error.message}`
              : 'La vente est conservée localement, mais son état de synchronisation n’a pas pu être actualisé.',
          );
          failed += 1;
        }
      }
      if (synced > 0) await refreshProducts();
      return { synced, conflicts, failed };
    })();
    saleSyncInProgress.current.set(syncKey, syncOperation);
    try {
      return await syncOperation;
    } finally {
      if (saleSyncInProgress.current.get(syncKey) === syncOperation) {
        saleSyncInProgress.current.delete(syncKey);
      }
    }
  }, [refreshProducts, saleScope, token]);

  const approvePriceConflict = useCallback(
    async (id: string): Promise<boolean> => {
      if (
        !token ||
        !saleScope ||
        !workspace?.user.roles.some((role) => role === 'manager' || role === 'owner')
      ) {
        return false;
      }

      const sale = (await listLocalSales(saleScope)).find((item) => item.id === id);
      if (!sale || sale.syncState !== 'conflict' || !sale.priceConflict) return false;

      const result = await syncSale(sale, { token, approveSnapshotPrice: true });
      if (!result.sale) {
        const saved = await saveLocalSale(
          { ...sale, priceConflict: result.priceConflict },
          saleScope,
          result.priceConflict || !result.retryable ? 'conflict' : 'pending',
          result.error ?? undefined,
        );
        setSales((current) => current.map((item) => (item.id === saved.id ? saved : item)));
        return false;
      }

      const saved = await saveLocalSale(result.sale, saleScope, 'synced', undefined, true);
      setSales((current) => current.map((item) => (item.id === saved.id ? saved : item)));
      await refreshProducts();
      return true;
    },
    [refreshProducts, saleScope, token, workspace?.user.roles],
  );

  useEffect(() => {
    if (!token || !saleScope) return;

    const networkSubscription = Network.addNetworkStateListener((state) => {
      if (state.isConnected && state.isInternetReachable !== false) {
        void syncPendingSales().catch((error: unknown) => {
          setSalesError(
            error instanceof Error
              ? error.message
              : 'Impossible de synchroniser les ventes locales.',
          );
        });
      }
    });
    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void syncPendingSales().catch((error: unknown) => {
          setSalesError(
            error instanceof Error
              ? error.message
              : 'Impossible de synchroniser les ventes locales.',
          );
        });
      }
    });
    void syncPendingSales().catch((error: unknown) => {
      setSalesError(
        error instanceof Error ? error.message : 'Impossible de synchroniser les ventes locales.',
      );
    });

    return () => {
      networkSubscription.remove();
      appStateSubscription.remove();
    };
  }, [saleScope, syncPendingSales, token]);

  const addSale = useCallback(
    async (sale: SaleRecord): Promise<SaleRecord> => {
      if (!saleScope) throw new Error('Une session valide est requise pour enregistrer la vente.');
      const queuedSale = await saveLocalSale(
        { ...sale, priceConflict: false },
        saleScope,
        'pending',
      );
      setSales((current) => [queuedSale, ...current.filter((item) => item.id !== queuedSale.id)]);
      const soldQuantities = new Map<number, number>();
      for (const item of queuedSale.items) {
        if (item.productId === null) continue;
        soldQuantities.set(item.productId, (soldQuantities.get(item.productId) ?? 0) + item.qty);
      }
      const updatedProducts = products.map((product) => {
        const soldQuantity = soldQuantities.get(product.id);
        return soldQuantity && typeof product.stock === 'number'
          ? { ...product, stock: Math.max(0, round3(product.stock - soldQuantity)) }
          : product;
      });
      setProducts(updatedProducts);
      setStockAlerts(findStockAlerts(updatedProducts));
      if (queuedSale.clientId != null) {
        setClients((current) =>
          current.map((client) =>
            client.id === queuedSale.clientId
              ? {
                  ...client,
                  totalSpent: client.totalSpent + queuedSale.total,
                  purchaseCount: client.purchaseCount + 1,
                }
              : client,
          ),
        );
      }
      try {
        await syncPendingSales();
        return (
          (await listLocalSales(saleScope)).find((item) => item.id === queuedSale.id) ?? queuedSale
        );
      } catch (error) {
        setSalesError(
          error instanceof Error
            ? `Vente conservée localement ; synchronisation en attente : ${error.message}`
            : 'Vente conservée localement ; synchronisation en attente.',
        );
        return queuedSale;
      }
    },
    [products, saleScope, syncPendingSales],
  );

  const refundSale = useCallback(
    async (id: string, reason: string): Promise<SaleRecord> => {
      const sale = sales.find((item) => item.id === id);
      if (!token || !saleScope) throw new Error('Une session valide est requise pour rembourser.');
      if (!sale || sale.syncState !== 'synced') {
        throw new Error('Seules les ventes synchronisées peuvent être remboursées.');
      }
      if (sale.status === 'refunded' || sale.status === 'cancelled') {
        throw new Error('Cette vente est déjà annulée ou remboursée.');
      }

      const saved = toSaleRecord(await refundSaleRequest(id, reason, token), sale);
      const persisted = await saveLocalSale(saved, saleScope, 'synced');
      setSales((current) => current.map((item) => (item.id === id ? persisted : item)));
      await refreshProducts();
      return persisted;
    },
    [refreshProducts, saleScope, sales, token],
  );

  const addClient = async (client: Omit<Client, 'id' | 'totalSpent' | 'purchaseCount'>) => {
    const saved = await createClientRequest(client, token);
    setClients((current) => [...current, saved]);
    return saved;
  };

  const updateClient = async (client: Client) => {
    const saved = await updateClientRequest(
      client.id,
      { name: client.name, phone: client.phone, email: client.email },
      token,
    );
    setClients((current) =>
      current.map((item) =>
        item.id === saved.id
          ? {
              ...saved,
              totalSpent: item.totalSpent,
              purchaseCount: item.purchaseCount,
            }
          : item,
      ),
    );
    return saved;
  };

  const deleteClient = async (id: number) => {
    await deleteClientRequest(id, token);
    setClients((current) => current.filter((item) => item.id !== id));
    setSales((current) =>
      current.map((sale) => (sale.clientId === id ? { ...sale, clientId: undefined } : sale)),
    );
  };

  const updateHospitalityOrderItems = async (
    tableId: string,
    items: Array<{ productId: number; quantity: number }>,
  ) => {
    if (!token) throw new Error('Une session valide est requise pour modifier une commande.');
    const table = tables.find((candidate) => candidate.id === tableId);
    if (!table) throw new Error('Table introuvable. Actualisez le plan de salle.');
    const order = table.activeOrder ?? (await openHospitalityOrderRequest(tableId, token));
    await updateHospitalityOrderItemsRequest(order.id, items, token);
    await refreshHospitality();
  };

  const cancelHospitalityOrder = async (orderId: string) => {
    if (!token) throw new Error('Une session valide est requise pour libérer une table.');
    await cancelHospitalityOrderRequest(orderId, token);
    await refreshHospitality();
  };

  const sendKitchenTicket = async (orderId: string) => {
    if (!token) throw new Error('Une session valide est requise pour envoyer en cuisine.');
    await sendHospitalityOrderToKitchen(orderId, token);
    await refreshHospitality();
  };

  const updateKitchenTicketStatus = async (ticketId: string, status: KitchenTicketStatus) => {
    if (!token || status === 'sent') {
      throw new Error('Une session valide est requise pour modifier le ticket cuisine.');
    }
    await updateKitchenTicketRequest(ticketId, status, token);
    await refreshHospitality();
  };

  const closeHospitalityOrder = async (
    orderId: string,
    paymentMethod: 'cash' | 'card' | 'mobile',
  ) => {
    if (!token || !saleScope) {
      throw new Error('Une session valide est requise pour encaisser la commande.');
    }
    const sale = await closeHospitalityOrderRequest(orderId, paymentMethod, token);
    const paymentLabel =
      sale.paymentMethod === 'cash' ? 'Cash' : sale.paymentMethod === 'card' ? 'Carte' : 'Mobile';
    const date = new Date(sale.createdAt);
    const localSale: SaleRecord = {
      id: sale.id,
      customer: sale.customerName,
      clientId: sale.customerId,
      items: sale.items.map((item) => ({
        productId: item.productId,
        name: item.productName,
        price: item.unitPrice,
        qty: item.quantity,
        unit: item.unit,
        taxRate: item.taxRate,
      })),
      subtotal: sale.subtotal,
      discount: sale.discount,
      total: sale.amount,
      paymentMethod: paymentLabel,
      amountReceived: sale.amountReceived,
      change: sale.change,
      date: sale.createdAt,
      time: date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      status: sale.status,
      synced: true,
      syncState: 'synced',
      fiscalTickets: sale.fiscalTickets,
    };
    const persistedSale = await saveLocalSale(localSale, saleScope, 'synced');
    setSales((current) => [
      persistedSale,
      ...current.filter((item) => item.id !== persistedSale.id),
    ]);
    await Promise.all([refreshHospitality(), refreshProducts()]);
    return persistedSale;
  };

  const value = useMemo(
    () => ({
      products,
      productsLoading,
      productsError,
      stockAlerts,
      stockAlertsError,
      refreshProducts,
      addProduct,
      updateProduct,
      adjustStock,
      getStockMovements,
      deleteProduct,
      uploadProductImage,
      deleteProductImage,
      sales,
      salesLoading,
      salesError,
      refreshSales,
      addSale,
      syncPendingSales,
      approvePriceConflict,
      refundSale,
      clients,
      clientsLoading,
      clientsError,
      refreshClients,
      addClient,
      updateClient,
      deleteClient,
      tables,
      hospitalityLoading,
      hospitalityError,
      refreshHospitality,
      updateHospitalityOrderItems,
      cancelHospitalityOrder,
      kitchenTickets,
      sendKitchenTicket,
      updateKitchenTicketStatus,
      closeHospitalityOrder,
    }),
    [
      products,
      productsLoading,
      productsError,
      stockAlerts,
      stockAlertsError,
      refreshProducts,
      addProduct,
      updateProduct,
      adjustStock,
      getStockMovements,
      deleteProduct,
      uploadProductImage,
      deleteProductImage,
      sales,
      salesLoading,
      salesError,
      refreshSales,
      addSale,
      syncPendingSales,
      approvePriceConflict,
      clients,
      clientsLoading,
      clientsError,
      refreshClients,
      addClient,
      updateClient,
      deleteClient,
      tables,
      hospitalityLoading,
      hospitalityError,
      refreshHospitality,
      updateHospitalityOrderItems,
      cancelHospitalityOrder,
      kitchenTickets,
      sendKitchenTicket,
      updateKitchenTicketStatus,
      closeHospitalityOrder,
      refundSale,
    ],
  );

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used within a DataProvider');
  return ctx;
}

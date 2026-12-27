import * as SQLite from 'expo-sqlite';

import type { Product, SaleItem, SaleRecord } from '../types';
import { round3 } from '../utils/format';

export type SaleSyncState = 'pending' | 'synced' | 'conflict';

export type SaleScope = {
  companyId: string;
  branchId: string;
};

type StoredSaleRow = {
  sale_json: string;
  sync_state: SaleSyncState;
  sync_error: string | null;
};

const databaseName = 'caisse-pos.db';
const currentSchemaVersion = 1;
let databasePromise: Promise<SQLite.SQLiteDatabase> | undefined;
let operationQueue: Promise<void> = Promise.resolve();

async function serializeDatabaseOperation<T>(operation: () => Promise<T>): Promise<T> {
  const previous = operationQueue;
  let release!: () => void;
  operationQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

function isProductRecord(value: unknown): value is Product {
  if (!value || typeof value !== 'object') return false;
  const product = value as Record<string, unknown>;
  return (
    typeof product.id === 'number' &&
    typeof product.name === 'string' &&
    typeof product.price === 'number' &&
    typeof product.barcode === 'string' &&
    (product.category === undefined ||
      product.category === null ||
      typeof product.category === 'string') &&
    (product.stock === undefined || product.stock === null || typeof product.stock === 'number') &&
    (product.lowStockThreshold === undefined ||
      (typeof product.lowStockThreshold === 'number' && product.lowStockThreshold >= 0)) &&
    (product.imageUrl === undefined ||
      product.imageUrl === null ||
      typeof product.imageUrl === 'string')
  );
}

function isSaleRecord(value: unknown): value is SaleRecord {
  if (!value || typeof value !== 'object') return false;
  const sale = value as Record<string, unknown>;
  return (
    typeof sale.id === 'string' &&
    typeof sale.customer === 'string' &&
    typeof sale.total === 'number' &&
    Number.isFinite(sale.total) &&
    typeof sale.date === 'string' &&
    Number.isFinite(Date.parse(sale.date)) &&
    Array.isArray(sale.items) &&
    sale.items.every(isSaleItemRecord)
  );
}

function isSaleItemRecord(value: unknown): value is SaleItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Record<string, unknown>;
  return (
    (item.productId === null || typeof item.productId === 'number') &&
    typeof item.name === 'string' &&
    typeof item.price === 'number' &&
    Number.isFinite(item.price) &&
    typeof item.qty === 'number' &&
    Number.isFinite(item.qty) &&
    item.qty > 0
  );
}

async function getDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (!databasePromise) {
    databasePromise = (async () => {
      const database = await SQLite.openDatabaseAsync(databaseName);
      await database.execAsync('PRAGMA journal_mode = WAL;');

      const version = await database.getFirstAsync<{ user_version: number }>(
        'PRAGMA user_version;',
      );
      if (!version) throw new Error('Impossible de lire la version de la base locale.');
      if (version.user_version > currentSchemaVersion) {
        throw new Error('La base locale est plus récente que cette version de l’application.');
      }

      if (version.user_version < 1) {
        await database.execAsync(`
          CREATE TABLE local_products (
            company_id TEXT NOT NULL,
            product_id INTEGER NOT NULL,
            product_json TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (company_id, product_id)
          );
          CREATE INDEX local_products_company_idx ON local_products(company_id);
          CREATE TABLE local_sales (
            id TEXT NOT NULL,
            company_id TEXT NOT NULL,
            branch_id TEXT NOT NULL,
            sale_json TEXT NOT NULL,
            sync_state TEXT NOT NULL CHECK (sync_state IN ('pending', 'synced', 'conflict')),
            sync_error TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (id, company_id, branch_id)
          );
          CREATE INDEX local_sales_queue_idx
            ON local_sales(company_id, branch_id, sync_state, created_at);
          PRAGMA user_version = 1;
        `);
      }

      return database;
    })().catch((error: unknown) => {
      databasePromise = undefined;
      throw error;
    });
  }
  return databasePromise;
}

function fromRow(row: StoredSaleRow): SaleRecord {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.sale_json);
  } catch (error) {
    throw new Error(
      `Données de vente locales corrompues : ${error instanceof Error ? error.message : 'JSON invalide.'}`,
    );
  }
  if (!isSaleRecord(parsed)) {
    throw new Error('Les données de vente locales ne respectent pas le format attendu.');
  }

  return {
    ...parsed,
    synced: row.sync_state === 'synced',
    syncState: row.sync_state,
    syncError: row.sync_error ?? undefined,
  };
}

export async function listLocalSales(scope: SaleScope): Promise<SaleRecord[]> {
  return serializeDatabaseOperation(async () => {
    const database = await getDatabase();
    const rows = await database.getAllAsync<StoredSaleRow>(
      `SELECT sale_json, sync_state, sync_error
       FROM local_sales
       WHERE company_id = ? AND branch_id = ?
       ORDER BY created_at DESC;`,
      scope.companyId,
      scope.branchId,
    );
    return rows.map(fromRow);
  });
}

export async function listLocalProducts(companyId: string): Promise<Product[]> {
  return serializeDatabaseOperation(async () => {
    const database = await getDatabase();
    const rows = await database.getAllAsync<{ product_json: string }>(
      'SELECT product_json FROM local_products WHERE company_id = ? ORDER BY product_id;',
      companyId,
    );
    return rows.map(({ product_json }) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(product_json);
      } catch (error) {
        throw new Error(
          `Données de produit locales corrompues : ${error instanceof Error ? error.message : 'JSON invalide.'}`,
        );
      }
      if (!isProductRecord(parsed)) {
        throw new Error('Les données de produit locales ne respectent pas le format attendu.');
      }
      return parsed;
    });
  });
}

export async function replaceLocalProducts(companyId: string, products: Product[]): Promise<void> {
  await serializeDatabaseOperation(async () => {
    const database = await getDatabase();
    await database.withTransactionAsync(async () => {
      await database.runAsync('DELETE FROM local_products WHERE company_id = ?;', companyId);
      for (const product of products) {
        await database.runAsync(
          `INSERT INTO local_products(company_id, product_id, product_json, updated_at)
           VALUES (?, ?, ?, ?);`,
          companyId,
          product.id,
          JSON.stringify(product),
          new Date().toISOString(),
        );
      }
    });
  });
}

export async function upsertLocalProduct(companyId: string, product: Product): Promise<void> {
  await serializeDatabaseOperation(async () => {
    const database = await getDatabase();
    await database.runAsync(
      `INSERT INTO local_products(company_id, product_id, product_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(company_id, product_id) DO UPDATE SET
         product_json = excluded.product_json,
         updated_at = excluded.updated_at;`,
      companyId,
      product.id,
      JSON.stringify(product),
      new Date().toISOString(),
    );
  });
}

export async function removeLocalProduct(companyId: string, productId: number): Promise<void> {
  await serializeDatabaseOperation(async () => {
    const database = await getDatabase();
    await database.runAsync(
      'DELETE FROM local_products WHERE company_id = ? AND product_id = ?;',
      companyId,
      productId,
    );
  });
}

export async function listPendingLocalSales(scope: SaleScope): Promise<SaleRecord[]> {
  return serializeDatabaseOperation(async () => {
    const database = await getDatabase();
    const rows = await database.getAllAsync<StoredSaleRow>(
      `SELECT sale_json, sync_state, sync_error
       FROM local_sales
       WHERE company_id = ? AND branch_id = ? AND sync_state = 'pending'
       ORDER BY created_at ASC;`,
      scope.companyId,
      scope.branchId,
    );
    return rows.map(fromRow);
  });
}

export async function saveLocalSale(
  sale: SaleRecord,
  scope: SaleScope,
  syncState: SaleSyncState,
  syncError?: string,
  reconcileCachedStock = false,
): Promise<SaleRecord> {
  return serializeDatabaseOperation(async () => {
    const database = await getDatabase();
    const savedSale: SaleRecord = {
      ...sale,
      synced: syncState === 'synced',
      syncState,
      syncError,
      priceConflict: syncState === 'synced' ? false : sale.priceConflict,
    };
    const timestamp = new Date().toISOString();

    await database.withTransactionAsync(async () => {
      const existingSale = await database.getFirstAsync<{ sync_state: SaleSyncState }>(
        `SELECT sync_state FROM local_sales
         WHERE id = ? AND company_id = ? AND branch_id = ?;`,
        sale.id,
        scope.companyId,
        scope.branchId,
      );
      if (syncState === 'synced' && reconcileCachedStock && existingSale?.sync_state !== 'synced') {
        const quantities = new Map<number, number>();
        for (const item of sale.items) {
          if (item.productId === null) continue;
          quantities.set(item.productId, (quantities.get(item.productId) ?? 0) + item.qty);
        }

        for (const [productId, quantity] of quantities) {
          const row = await database.getFirstAsync<{ product_json: string }>(
            `SELECT product_json FROM local_products
             WHERE company_id = ? AND product_id = ?;`,
            scope.companyId,
            productId,
          );
          if (!row) continue;

          let parsed: unknown;
          try {
            parsed = JSON.parse(row.product_json);
          } catch (error) {
            throw new Error(
              `Données de produit locales corrompues : ${error instanceof Error ? error.message : 'JSON invalide.'}`,
            );
          }
          if (!isProductRecord(parsed)) {
            throw new Error('Les données de produit locales ne respectent pas le format attendu.');
          }
          if (typeof parsed.stock !== 'number') continue;

          await database.runAsync(
            `UPDATE local_products SET product_json = ?, updated_at = ?
             WHERE company_id = ? AND product_id = ?;`,
            JSON.stringify({ ...parsed, stock: Math.max(0, round3(parsed.stock - quantity)) }),
            timestamp,
            scope.companyId,
            productId,
          );
        }
      }

      await database.runAsync(
        `INSERT INTO local_sales (
           id, company_id, branch_id, sale_json, sync_state, sync_error, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id, company_id, branch_id) DO UPDATE SET
           sale_json = excluded.sale_json,
           sync_state = excluded.sync_state,
           sync_error = excluded.sync_error,
           updated_at = excluded.updated_at;`,
        sale.id,
        scope.companyId,
        scope.branchId,
        JSON.stringify(savedSale),
        syncState,
        syncError ?? null,
        sale.date,
        timestamp,
      );
    });

    return savedSale;
  });
}

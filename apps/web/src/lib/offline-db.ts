"use client";

import Dexie, { type Table } from "dexie";
import type { PublicBootstrap, PublicCatalog } from "./schemas";

export interface CachedPOSRecord {
  outlet_id: string;
  bootstrap: PublicBootstrap;
  catalog: PublicCatalog;
  cached_at: string;
}

export interface OfflineOrderLinePayload {
  product_id: string;
  quantity: number;
  modifier_ids: string[];
  notes: string;
}

export interface OfflineCashOrderRecord {
  offline_client_id: string;
  outlet_id: string;
  order_channel: "POS_DINE_IN" | "POS_TAKEAWAY" | "POS_PICKUP";
  customer_name: string;
  customer_phone: string;
  cash_received_idr: number;
  estimated_total_idr: number;
  items_summary: string;
  items: OfflineOrderLinePayload[];
  created_at_client: string;
  status: "PENDING" | "SYNCED" | "FAILED";
  synced_order_number?: string;
  last_error?: string;
}

class POSOfflineDatabase extends Dexie {
  cachedCatalogs!: Table<CachedPOSRecord, string>;
  offlineCashOrders!: Table<OfflineCashOrderRecord, string>;

  constructor() {
    super("qsr_o2o_pos_offline_v1");
    this.version(1).stores({
      cachedCatalogs: "outlet_id, cached_at",
      offlineCashOrders:
        "offline_client_id, outlet_id, status, created_at_client",
    });
  }
}

let dbInstance: POSOfflineDatabase | null = null;

function getOfflineDB(): POSOfflineDatabase | null {
  if (typeof window === "undefined" || typeof indexedDB === "undefined") {
    return null;
  }
  if (!dbInstance) {
    dbInstance = new POSOfflineDatabase();
  }
  return dbInstance;
}

export async function saveCachedPOSData(
  outletId: string,
  bootstrap: PublicBootstrap,
  catalog: PublicCatalog
): Promise<void> {
  const db = getOfflineDB();
  if (!db) return;
  await db.cachedCatalogs.put({
    outlet_id: outletId,
    bootstrap,
    catalog,
    cached_at: new Date().toISOString(),
  });
}

export async function loadCachedPOSData(
  outletId: string
): Promise<CachedPOSRecord | null> {
  const db = getOfflineDB();
  if (!db) return null;
  const row = await db.cachedCatalogs.get(outletId);
  return row ?? null;
}

export async function enqueueOfflineCashOrder(
  record: OfflineCashOrderRecord
): Promise<void> {
  const db = getOfflineDB();
  if (!db) {
    throw new Error("IndexedDB tidak tersedia pada browser ini.");
  }
  await db.offlineCashOrders.put(record);
}

export async function listOfflineOrdersByOutlet(
  outletId: string
): Promise<OfflineCashOrderRecord[]> {
  const db = getOfflineDB();
  if (!db) return [];
  const rows = await db.offlineCashOrders
    .where("outlet_id")
    .equals(outletId)
    .toArray();
  return rows.sort((a, b) =>
    b.created_at_client.localeCompare(a.created_at_client)
  );
}

export async function listPendingOfflineOrders(
  outletId: string
): Promise<OfflineCashOrderRecord[]> {
  const all = await listOfflineOrdersByOutlet(outletId);
  return all.filter((r) => r.status === "PENDING" || r.status === "FAILED");
}

export async function markOfflineOrderSynced(
  offlineClientId: string,
  orderNumber: string
): Promise<void> {
  const db = getOfflineDB();
  if (!db) return;
  await db.offlineCashOrders.update(offlineClientId, {
    status: "SYNCED",
    synced_order_number: orderNumber,
    last_error: undefined,
  });
}

export async function markOfflineOrderFailed(
  offlineClientId: string,
  errorMessage: string
): Promise<void> {
  const db = getOfflineDB();
  if (!db) return;
  await db.offlineCashOrders.update(offlineClientId, {
    status: "FAILED",
    last_error: errorMessage,
  });
}

export async function clearSyncedOfflineOrders(
  outletId: string
): Promise<void> {
  const db = getOfflineDB();
  if (!db) return;
  const all = await listOfflineOrdersByOutlet(outletId);
  const syncedIds = all
    .filter((r) => r.status === "SYNCED")
    .map((r) => r.offline_client_id);
  if (syncedIds.length > 0) {
    await db.offlineCashOrders.bulkDelete(syncedIds);
  }
}

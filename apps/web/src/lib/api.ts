import { z } from "zod";
import {
  apiErrorEnvelopeSchema,
  createPrintAgentResultSchema,
  diningTableSchema,
  foodcourtLedgerReportSchema,
  foodcourtVendorSchema,
  kdsBoardResponseSchema,
  kdsTicketCardSchema,
  kitchenStationSchema,
  orderDetailSchema,
  outletSettingsSchema,
  paymentConfigSummarySchema,
  posTableViewSchema,
  printAgentSchema,
  printerSchema,
  publicBootstrapSchema,
  publicCatalogSchema,
  publicLoyaltySchema,
  queueDisplayResponseSchema,
  reprintResultSchema,
  salesReportSchema,
  settleLedgerResultSchema,
  shiftReportRowSchema,
  shiftSummarySchema,
  splitPOSOrderResultSchema,
  syncOfflineOrderEntrySchema,
  tableSessionSchema,
  tokenPairSchema,
  userProfileSchema,
  voidAuditRowSchema,
  wahaConfigSummarySchema,
  type CreatePrintAgentResult,
  type DiningTable,
  type FoodcourtLedgerReport,
  type FoodcourtVendor,
  type KDSBoardResponse,
  type KDSTicketCard,
  type KitchenStation,
  type OrderDetail,
  type OutletSettings,
  type PaymentConfigSummary,
  type POSTableView,
  type PrintAgentView,
  type PrinterView,
  type PublicBootstrap,
  type PublicCatalog,
  type PublicLoyalty,
  type QueueDisplayResponse,
  type SalesReport,
  type SettleLedgerResult,
  type ShiftReportRow,
  type ShiftSummary,
  type SplitPOSOrderResult,
  type SyncOfflineOrderEntry,
  type TableSession,
  type TokenPair,
  type UserProfile,
  type VoidAuditRow,
  type WahaConfigSummary,
} from "./schemas";

function getApiBaseUrl(): string {
  if (typeof window === "undefined" && process.env.INTERNAL_API_BASE_URL) {
    return process.env.INTERNAL_API_BASE_URL.replace(/\/+$/, "");
  }
  return (
    process.env.NEXT_PUBLIC_API_BASE_URL?.replace(/\/+$/, "") ||
    "http://localhost:8080/api/v1"
  );
}

interface AuthRefreshBridge {
  getRefreshToken: () => string | null;
  onSessionRefreshed: (pair: TokenPair) => void;
  onSessionExpired: () => void;
}

let authBridge: AuthRefreshBridge | null = null;
let inFlightRefresh: Promise<string | null> | null = null;

export function registerAuthRefreshBridge(bridge: AuthRefreshBridge): void {
  authBridge = bridge;
}

async function performSingleFlightRefresh(): Promise<string | null> {
  if (typeof window === "undefined" || !authBridge) return null;
  const refreshToken = authBridge.getRefreshToken();
  if (!refreshToken) return null;

  if (!inFlightRefresh) {
    inFlightRefresh = (async () => {
      try {
        const res = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
          method: "POST",
          cache: "no-store",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ refresh_token: refreshToken }),
        });
        if (!res.ok) {
          authBridge?.onSessionExpired();
          return null;
        }
        const json: unknown = await res.json();
        const parsed = envelopeSchema(tokenPairSchema).safeParse(json);
        if (!parsed.success) {
          authBridge?.onSessionExpired();
          return null;
        }
        authBridge?.onSessionRefreshed(parsed.data.data);
        return parsed.data.data.access_token;
      } catch {
        return null;
      } finally {
        inFlightRefresh = null;
      }
    })();
  }
  return inFlightRefresh;
}

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiClientError";
    this.status = status;
    this.code = code;
  }
}

function envelopeSchema<T extends z.ZodTypeAny>(dataSchema: T) {
  return z.object({
    data: dataSchema,
    meta: z
      .object({
        request_id: z.string().optional(),
        sequence_id: z.number().int().optional(),
      })
      .optional(),
  });
}

function extractAuthHeader(headers?: HeadersInit): string | null {
  if (!headers) return null;
  if (headers instanceof Headers) {
    return headers.get("Authorization");
  }
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => k.toLowerCase() === "authorization");
    return found ? found[1] : null;
  }
  const rec = headers as Record<string, string>;
  return rec.Authorization ?? rec.authorization ?? null;
}

function withUpdatedBearer(headers: HeadersInit | undefined, nextToken: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (headers instanceof Headers) {
    headers.forEach((v, k) => {
      out[k] = v;
    });
  } else if (Array.isArray(headers)) {
    for (const [k, v] of headers) {
      out[k] = v;
    }
  } else if (headers) {
    Object.assign(out, headers);
  }
  delete out.authorization;
  out.Authorization = `Bearer ${nextToken}`;
  return out;
}

async function requestValidated<T extends z.ZodTypeAny>(
  path: string,
  dataSchema: T,
  init?: RequestInit,
  allowRefreshRetry = true
): Promise<z.infer<T>> {
  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...init,
    cache: "no-store",
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...(init?.headers ?? {}),
    },
  });

  if (
    res.status === 401 &&
    allowRefreshRetry &&
    typeof window !== "undefined" &&
    !path.startsWith("/auth/") &&
    extractAuthHeader(init?.headers) !== null
  ) {
    const freshToken = await performSingleFlightRefresh();
    if (freshToken) {
      return requestValidated(
        path,
        dataSchema,
        {
          ...init,
          headers: withUpdatedBearer(init?.headers, freshToken),
        },
        false
      );
    }
  }

  const rawText = await res.text();
  let parsedJson: unknown = null;
  try {
    parsedJson = rawText ? JSON.parse(rawText) : null;
  } catch {
    throw new ApiClientError(
      res.status,
      "INVALID_RESPONSE",
      "Server mengembalikan format respons yang tidak dikenali."
    );
  }

  if (!res.ok) {
    const errParsed = apiErrorEnvelopeSchema.safeParse(parsedJson);
    if (errParsed.success) {
      throw new ApiClientError(
        res.status,
        errParsed.data.error.code,
        errParsed.data.error.message
      );
    }
    throw new ApiClientError(
      res.status,
      "HTTP_ERROR",
      `Permintaan gagal dengan kode HTTP ${res.status}.`
    );
  }

  const okParsed = envelopeSchema(dataSchema).safeParse(parsedJson);
  if (!okParsed.success) {
    throw new ApiClientError(
      500,
      "SCHEMA_MISMATCH",
      "Data dari server tidak sesuai kontrak skema."
    );
  }
  return okParsed.data.data;
}

export async function fetchOutletBootstrap(
  slug: string,
  params?: { tableToken?: string; sessionToken?: string }
): Promise<PublicBootstrap> {
  const qs = new URLSearchParams();
  if (params?.tableToken) qs.set("table_token", params.tableToken);
  if (params?.sessionToken) qs.set("session_token", params.sessionToken);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/bootstrap${suffix}`,
    publicBootstrapSchema
  );
}

export async function fetchOutletCatalog(slug: string): Promise<PublicCatalog> {
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/catalog`,
    publicCatalogSchema
  );
}

export interface CreatePublicOrderPayload {
  order_channel: "QR_DINE_IN" | "QR_PICKUP";
  table_token?: string;
  session_token?: string;
  customer_name?: string;
  customer_phone?: string;
  pickup_eta_minutes?: number;
  items: Array<{
    product_id: string;
    quantity: number;
    modifier_ids: string[];
    notes: string;
  }>;
}

export async function createPublicOrder(
  slug: string,
  payload: CreatePublicOrderPayload,
  idempotencyKey: string
): Promise<OrderDetail> {
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/orders`,
    orderDetailSchema,
    {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchPublicOrder(
  slug: string,
  orderNumber: string
): Promise<OrderDetail> {
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderNumber)}`,
    orderDetailSchema
  );
}

export async function simulateDevPay(
  slug: string,
  orderNumber: string
): Promise<OrderDetail> {
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/orders/${encodeURIComponent(orderNumber)}/dev-simulate-pay`,
    orderDetailSchema,
    { method: "POST" }
  );
}

export async function loginStaff(
  email: string,
  password: string
): Promise<TokenPair> {
  return requestValidated("/auth/login", tokenPairSchema, {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export async function logoutStaff(
  accessToken: string,
  refreshToken: string
): Promise<void> {
  try {
    await fetch(`${getApiBaseUrl()}/auth/logout`, {
      method: "POST",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
    });
  } catch {
    // Best-effort server revoke; local session is always cleared.
  }
}

export async function fetchAuthMe(accessToken: string): Promise<UserProfile> {
  return requestValidated("/auth/me", userProfileSchema, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export async function fetchKDSTickets(
  outletId: string,
  accessToken: string,
  params?: { stationId?: string; sinceSequenceId?: number }
): Promise<KDSBoardResponse> {
  const qs = new URLSearchParams();
  if (params?.stationId) qs.set("station_id", params.stationId);
  if (params?.sinceSequenceId && params.sinceSequenceId > 0) {
    qs.set("since_sequence_id", String(params.sinceSequenceId));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/kds/tickets${suffix}`,
    kdsBoardResponseSchema,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function updateKDSTicketStatus(
  outletId: string,
  ticketId: string,
  status: "COOKING" | "READY" | "SERVED" | "CANCELLED",
  accessToken: string
): Promise<KDSTicketCard> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/kds/tickets/${encodeURIComponent(ticketId)}/status`,
    kdsTicketCardSchema,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ status }),
    }
  );
}

export async function fetchPublicQueueDisplay(
  slug: string
): Promise<QueueDisplayResponse> {
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/queue-display`,
    queueDisplayResponseSchema
  );
}

export async function fetchPublicLoyalty(
  slug: string,
  phone: string
): Promise<PublicLoyalty> {
  const qs = new URLSearchParams({ phone });
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/loyalty?${qs.toString()}`,
    publicLoyaltySchema
  );
}

// =========================================================================
// POS Kasir, Shift, Open Bill, Split/Merge, Void & Offline Sync APIs
// =========================================================================

export async function fetchPOSBootstrap(
  outletId: string,
  accessToken: string
): Promise<PublicBootstrap> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/bootstrap`,
    publicBootstrapSchema,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function fetchPOSCatalog(
  outletId: string,
  accessToken: string
): Promise<PublicCatalog> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/catalog`,
    publicCatalogSchema,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function fetchActiveShift(
  outletId: string,
  accessToken: string
): Promise<ShiftSummary | null> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/shifts/active`,
    shiftSummarySchema.nullable(),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function openShift(
  outletId: string,
  accessToken: string,
  payload: { opening_cash_idr: number; notes?: string }
): Promise<ShiftSummary> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/shifts/open`,
    shiftSummarySchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function addShiftCashMovement(
  outletId: string,
  shiftId: string,
  accessToken: string,
  payload: {
    movement_type: "CASH_IN" | "CASH_OUT";
    amount_idr: number;
    reason: string;
  }
): Promise<ShiftSummary> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/shifts/${encodeURIComponent(shiftId)}/cash-movements`,
    shiftSummarySchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function closeShift(
  outletId: string,
  shiftId: string,
  accessToken: string,
  payload: { actual_cash_idr: number; notes?: string }
): Promise<ShiftSummary> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/shifts/${encodeURIComponent(shiftId)}/close`,
    shiftSummarySchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchPOSTables(
  outletId: string,
  accessToken: string
): Promise<POSTableView[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/tables`,
    z.array(posTableViewSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function openTableSession(
  outletId: string,
  tableId: string,
  accessToken: string,
  guestCount: number
): Promise<TableSession> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/tables/${encodeURIComponent(tableId)}/open-session`,
    tableSessionSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ guest_count: guestCount }),
    }
  );
}

export async function moveTableSession(
  outletId: string,
  sessionId: string,
  targetTableId: string,
  accessToken: string
): Promise<TableSession> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/table-sessions/${encodeURIComponent(sessionId)}/move`,
    tableSessionSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ target_table_id: targetTableId }),
    }
  );
}

export async function mergeTableSessions(
  outletId: string,
  targetSessionId: string,
  sourceSessionIds: string[],
  accessToken: string
): Promise<OrderDetail | null> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/table-sessions/merge`,
    orderDetailSchema.nullable(),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        target_session_id: targetSessionId,
        source_session_ids: sourceSessionIds,
      }),
    }
  );
}

export async function fetchActivePOSOrders(
  outletId: string,
  accessToken: string
): Promise<OrderDetail[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/orders`,
    z.array(orderDetailSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export interface CreatePOSOrderPayload {
  order_channel: "POS_DINE_IN" | "POS_TAKEAWAY" | "POS_PICKUP";
  action: "OPEN_BILL" | "PAY_NOW";
  table_id?: string | null;
  table_session_id?: string | null;
  customer_name?: string;
  customer_phone?: string;
  payment_method?: "CASH" | "QRIS_DYNAMIC" | "EDC" | "TRANSFER";
  cash_received_idr?: number;
  manual_ref_number?: string;
  items: Array<{
    product_id: string;
    quantity: number;
    modifier_ids: string[];
    notes: string;
  }>;
}

export async function createPOSOrder(
  outletId: string,
  accessToken: string,
  payload: CreatePOSOrderPayload,
  idempotencyKey: string
): Promise<OrderDetail> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/orders`,
    orderDetailSchema,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
    }
  );
}

export interface PayPOSOrderPayload {
  method: "CASH" | "QRIS_DYNAMIC" | "EDC" | "TRANSFER";
  amount_idr: number;
  cash_received_idr?: number;
  manual_ref_number?: string;
}

export async function payPOSOrder(
  outletId: string,
  orderId: string,
  accessToken: string,
  payload: PayPOSOrderPayload,
  idempotencyKey: string
): Promise<OrderDetail> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/orders/${encodeURIComponent(orderId)}/pay`,
    orderDetailSchema,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify(payload),
    }
  );
}

export async function splitPOSOrder(
  outletId: string,
  orderId: string,
  accessToken: string,
  payload:
    | { mode: "BY_ITEMS"; item_ids: string[] }
    | { mode: "BY_AMOUNT"; amount_idr: number }
): Promise<SplitPOSOrderResult> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/orders/${encodeURIComponent(orderId)}/split`,
    splitPOSOrderResultSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function voidPOSOrder(
  outletId: string,
  orderId: string,
  accessToken: string,
  payload: {
    action_type: "VOID_ITEM" | "VOID_ORDER";
    order_item_id?: string;
    manager_pin: string;
    reason: string;
  }
): Promise<OrderDetail> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/orders/${encodeURIComponent(orderId)}/void`,
    orderDetailSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function reprintPOSOrder(
  outletId: string,
  orderId: string,
  accessToken: string
): Promise<{ queued: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/orders/${encodeURIComponent(orderId)}/reprint`,
    reprintResultSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export interface OfflineSyncOrderPayload {
  offline_client_id: string;
  order_channel: "POS_DINE_IN" | "POS_TAKEAWAY" | "POS_PICKUP";
  customer_name?: string;
  customer_phone?: string;
  cash_received_idr: number;
  created_at_client: string;
  items: Array<{
    product_id: string;
    quantity: number;
    modifier_ids: string[];
    notes: string;
  }>;
}

export async function syncOfflineCashOrders(
  outletId: string,
  accessToken: string,
  orders: OfflineSyncOrderPayload[]
): Promise<SyncOfflineOrderEntry[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/orders/sync-offline`,
    z.array(syncOfflineOrderEntrySchema),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ orders }),
    }
  );
}

// =========================================================================
// Phase 4: Back-Office Admin, Analytics & Food Court Revenue Sharing APIs
// =========================================================================

export async function fetchAdminSalesReport(
  outletId: string,
  accessToken: string,
  params?: { from?: string; to?: string }
): Promise<SalesReport> {
  const qs = new URLSearchParams();
  if (params?.from) qs.set("from", params.from);
  if (params?.to) qs.set("to", params.to);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/reports/sales${suffix}`,
    salesReportSchema,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function fetchAdminShiftReport(
  outletId: string,
  accessToken: string
): Promise<ShiftReportRow[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/reports/shifts`,
    z.array(shiftReportRowSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function fetchAdminVoidAudits(
  outletId: string,
  accessToken: string
): Promise<VoidAuditRow[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/reports/voids`,
    z.array(voidAuditRowSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function fetchAdminVendors(
  outletId: string,
  accessToken: string
): Promise<FoodcourtVendor[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/vendors`,
    z.array(foodcourtVendorSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function createAdminVendor(
  outletId: string,
  accessToken: string,
  payload: { name: string; slug?: string; commission_bps: number }
): Promise<FoodcourtVendor> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/vendors`,
    foodcourtVendorSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchAdminFoodcourtLedger(
  outletId: string,
  accessToken: string,
  params?: { from?: string; to?: string; vendorId?: string }
): Promise<FoodcourtLedgerReport> {
  const qs = new URLSearchParams();
  if (params?.from) qs.set("from", params.from);
  if (params?.to) qs.set("to", params.to);
  if (params?.vendorId) qs.set("vendor_id", params.vendorId);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/reports/foodcourt-ledger${suffix}`,
    foodcourtLedgerReportSchema,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function settleAdminFoodcourtVendor(
  outletId: string,
  accessToken: string,
  vendorId: string
): Promise<SettleLedgerResult> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/reports/foodcourt-ledger/settle`,
    settleLedgerResultSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ vendor_id: vendorId }),
    }
  );
}

export async function fetchAdminSettings(
  outletId: string,
  accessToken: string
): Promise<OutletSettings> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/settings`,
    outletSettingsSchema,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function updateAdminSettings(
  outletId: string,
  accessToken: string,
  settings: OutletSettings
): Promise<OutletSettings> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/settings`,
    outletSettingsSchema,
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(settings),
    }
  );
}

export async function fetchAdminPaymentConfigs(
  outletId: string,
  accessToken: string
): Promise<PaymentConfigSummary[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/payment-configs`,
    z.array(paymentConfigSummarySchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function upsertAdminPaymentConfig(
  outletId: string,
  accessToken: string,
  payload: {
    provider: "MIDTRANS" | "XENDIT";
    is_production: boolean;
    is_active: boolean;
    server_key: string;
    client_key?: string;
    webhook_token?: string;
    qris_acquirer?: string;
  }
): Promise<PaymentConfigSummary> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/payment-configs`,
    paymentConfigSummarySchema,
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchAdminWahaConfig(
  outletId: string,
  accessToken: string
): Promise<WahaConfigSummary> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/waha-config`,
    wahaConfigSummarySchema,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function upsertAdminWahaConfig(
  outletId: string,
  accessToken: string,
  payload: {
    is_enabled: boolean;
    api_url: string;
    session_name: string;
    api_key?: string;
  }
): Promise<WahaConfigSummary> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/waha-config`,
    wahaConfigSummarySchema,
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function testAdminWaha(
  outletId: string,
  accessToken: string,
  phone: string
): Promise<{ sent: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/waha/test`,
    z.object({ sent: z.boolean() }),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ phone }),
    }
  );
}

export async function fetchAdminStations(
  outletId: string,
  accessToken: string
): Promise<KitchenStation[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/stations`,
    z.array(kitchenStationSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function fetchAdminTables(
  outletId: string,
  accessToken: string
): Promise<DiningTable[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/tables`,
    z.array(diningTableSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function updateAdminProductStock(
  outletId: string,
  productId: string,
  accessToken: string,
  payload: { track_stock: boolean; daily_stock: number; is_available: boolean }
): Promise<unknown> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/products/${encodeURIComponent(productId)}/stock`,
    z.unknown(),
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function createAdminProduct(
  outletId: string,
  accessToken: string,
  payload: {
    category_id: string;
    station_id?: string | null;
    vendor_id?: string | null;
    sku: string;
    name: string;
    description?: string;
    price_idr: number;
    track_stock: boolean;
    daily_stock: number;
    is_available: boolean;
  }
): Promise<unknown> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/products`,
    z.unknown(),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchAdminPrintAgents(
  outletId: string,
  accessToken: string
): Promise<PrintAgentView[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/print-agents`,
    z.array(printAgentSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function createAdminPrintAgent(
  outletId: string,
  accessToken: string,
  name: string
): Promise<CreatePrintAgentResult> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/print-agents`,
    createPrintAgentResultSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ name }),
    }
  );
}

export async function fetchAdminPrinters(
  outletId: string,
  accessToken: string
): Promise<PrinterView[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/printers`,
    z.array(printerSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function triggerAdminTestPrint(
  outletId: string,
  printerId: string,
  accessToken: string
): Promise<unknown> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/printers/${encodeURIComponent(printerId)}/test`,
    z.unknown(),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function createAdminPrinter(
  outletId: string,
  accessToken: string,
  payload: {
    print_agent_id?: string | null;
    station_id?: string | null;
    name: string;
    role: "CASHIER_RECEIPT" | "KITCHEN_TICKET";
    connection_type: "TCP_LAN" | "USB";
    connection_target: string;
    paper_width_mm: 58 | 80;
    copies?: number;
  }
): Promise<PrinterView> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/printers`,
    printerSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function createAdminTable(
  outletId: string,
  accessToken: string,
  payload: {
    code: string;
    label: string;
    area: string;
    capacity: number;
  }
): Promise<DiningTable> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/tables`,
    diningTableSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

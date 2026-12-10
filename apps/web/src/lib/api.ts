import { z } from "zod";
import {
  apiErrorEnvelopeSchema,
  brandingUpdateResultSchema,
  createPrintAgentResultSchema,
  customerSummarySchema,
  diningTableSchema,
  expediterOrderViewSchema,
  foodcourtLedgerReportSchema,
  foodcourtVendorSchema,
  kdsBoardResponseSchema,
  kdsTicketCardSchema,
  kitchenStationSchema,
  modifierGroupSchema,
  modifierItemSchema,
  orderDetailSchema,
  outletSettingsSchema,
  ownerMultiOutletSchema,
  paymentConfigSummarySchema,
  posTableViewSchema,
  printAgentSchema,
  printProformaResultSchema,
  printerSchema,
  publicBootstrapSchema,
  publicCatalogSchema,
  publicLoyaltySchema,
  publicTableBillSchema,
  queueDisplayResponseSchema,
  reprintResultSchema,
  salesReportSchema,
  settleLedgerResultSchema,
  shiftReportRowSchema,
  shiftSummarySchema,
  splitPOSOrderResultSchema,
  staffMemberSchema,
  superadminOutletSchema,
  superadminOverviewSchema,
  superadminTenantSchema,
  syncOfflineOrderEntrySchema,
  tableServiceCallSchema,
  tableSessionSchema,
  tokenPairSchema,
  uploadedImageResultSchema,
  userProfileSchema,
  validateVoucherResponseSchema,
  vendorPortalDashboardSchema,
  vendorProductItemSchema,
  voidAuditRowSchema,
  voucherSchema,
  wahaConfigSummarySchema,
  type BrandingUpdateResult,
  type CreatePrintAgentResult,
  type CustomerSummary,
  type DiningTable,
  type ExpediterOrderView,
  type FoodcourtLedgerReport,
  type FoodcourtVendor,
  type KDSBoardResponse,
  type KDSTicketCard,
  type KitchenStation,
  type ModifierGroup,
  type ModifierItem,
  type OrderDetail,
  type OutletSettings,
  type OwnerMultiOutletSummary,
  type PaymentConfigSummary,
  type POSTableView,
  type PrintAgentView,
  type PrintProformaResult,
  type PrinterView,
  type PublicBootstrap,
  type PublicCatalog,
  type PublicLoyalty,
  type PublicTableBill,
  type QueueDisplayResponse,
  type SalesReport,
  type SettleLedgerResult,
  type ShiftReportRow,
  type ShiftSummary,
  type SplitPOSOrderResult,
  type StaffMember,
  type SuperadminOutlet,
  type SuperadminOverview,
  type SuperadminTenant,
  type SyncOfflineOrderEntry,
  type TableServiceCall,
  type TableSession,
  type TokenPair,
  type UploadedImageResult,
  type UserProfile,
  type ValidateVoucherResponse,
  type VendorPortalDashboard,
  type VendorProductItem,
  type VoidAuditRow,
  type VoucherView,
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
  table_session_pin?: string;
  customer_name?: string;
  customer_phone?: string;
  pickup_eta_minutes?: number;
  voucher_code?: string;
  redeem_points?: number;
  items: Array<{
    product_id: string;
    quantity: number;
    weight_grams?: number;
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
  guestCount: number,
  opts?: { down_payment_idr?: number; guest_notes?: string }
): Promise<TableSession> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/tables/${encodeURIComponent(tableId)}/open-session`,
    tableSessionSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        guest_count: guestCount,
        down_payment_idr: opts?.down_payment_idr ?? 0,
        guest_notes: opts?.guest_notes ?? "",
      }),
    }
  );
}

export async function markPOSTableClean(
  outletId: string,
  tableId: string,
  accessToken: string
): Promise<DiningTable> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/tables/${encodeURIComponent(tableId)}/mark-clean`,
    diningTableSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function cancelPOSTableSession(
  outletId: string,
  sessionId: string,
  accessToken: string
): Promise<TableSession> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/table-sessions/${encodeURIComponent(sessionId)}/cancel`,
    tableSessionSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function updatePOSTableSessionDeposit(
  outletId: string,
  sessionId: string,
  accessToken: string,
  payload: { down_payment_idr: number; guest_notes: string }
): Promise<TableSession> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/table-sessions/${encodeURIComponent(sessionId)}/deposit`,
    tableSessionSchema,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchPOSTableCalls(
  outletId: string,
  accessToken: string
): Promise<TableServiceCall[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/table-calls`,
    z.array(tableServiceCallSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function resolvePOSTableCall(
  outletId: string,
  callId: string,
  accessToken: string
): Promise<TableServiceCall> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/table-calls/${encodeURIComponent(callId)}/resolve`,
    tableServiceCallSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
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
  discount_idr?: number;
  manager_pin?: string;
  items: Array<{
    product_id: string;
    quantity: number;
    weight_grams?: number;
    weight_confirmed?: boolean;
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
  method: "CASH" | "QRIS_DYNAMIC" | "EDC" | "TRANSFER" | "DEPOSIT_DP";
  amount_idr: number;
  cash_received_idr?: number;
  manual_ref_number?: string;
  discount_idr?: number;
  voucher_code?: string;
  manager_pin?: string;
  apply_session_dp?: boolean;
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

export async function printPOSProformaBill(
  outletId: string,
  orderId: string,
  accessToken: string
): Promise<PrintProformaResult> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/orders/${encodeURIComponent(orderId)}/print-proforma`,
    printProformaResultSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function printPOSCheckerSlip(
  outletId: string,
  orderId: string,
  accessToken: string
): Promise<{ queued: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/orders/${encodeURIComponent(orderId)}/print-checker`,
    reprintResultSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function createPublicTableCall(
  slug: string,
  payload: {
    table_token?: string;
    session_token?: string;
    call_type: "CALL_WAITER" | "REQUEST_BILL" | "CUTLERY_REFILL" | "CLEAR_TABLE";
    note?: string;
  }
): Promise<TableServiceCall> {
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/table-calls`,
    tableServiceCallSchema,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export async function payPublicTableBillQRIS(
  slug: string,
  payload: {
    table_token?: string;
    session_token?: string;
    order_id?: string;
  }
): Promise<OrderDetail> {
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/table-bill/pay-qris`,
    orderDetailSchema,
    {
      method: "POST",
      body: JSON.stringify(payload),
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
    image_webp_url?: string;
    price_idr: number;
    cost_idr?: number;
    track_stock: boolean;
    daily_stock: number;
    is_available: boolean;
    is_upsell_recommended?: boolean;
    pricing_unit?: "PORTION" | "PER_100G";
    default_weight_grams?: number;
    min_weight_grams?: number;
    weight_step_grams?: number;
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

export async function updateAdminProduct(
  outletId: string,
  productId: string,
  accessToken: string,
  payload: {
    category_id: string;
    station_id?: string | null;
    vendor_id?: string | null;
    sku: string;
    name: string;
    description?: string;
    image_webp_url?: string;
    price_idr: number;
    cost_idr?: number;
    track_stock: boolean;
    daily_stock: number;
    is_available: boolean;
    is_upsell_recommended?: boolean;
    pricing_unit?: "PORTION" | "PER_100G";
    default_weight_grams?: number;
    min_weight_grams?: number;
    weight_step_grams?: number;
  }
): Promise<unknown> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/products/${encodeURIComponent(productId)}`,
    z.unknown(),
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteAdminProduct(
  outletId: string,
  productId: string,
  accessToken: string
): Promise<{ deleted: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/products/${encodeURIComponent(productId)}`,
    z.object({ deleted: z.boolean() }),
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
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
    role: "CASHIER_RECEIPT" | "KITCHEN_TICKET" | "CUP_STICKER";
    connection_type: "TCP_LAN" | "USB";
    connection_target: string;
    paper_width_mm: 40 | 50 | 58 | 80;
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

export async function fetchPublicTableBill(
  slug: string,
  opts?: { tableToken?: string; sessionToken?: string }
): Promise<PublicTableBill> {
  const qs = new URLSearchParams();
  if (opts?.tableToken) qs.set("table_token", opts.tableToken);
  if (opts?.sessionToken) qs.set("session_token", opts.sessionToken);
  const suffix = qs.toString() ? `?${qs.toString()}` : "";
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/table-bill${suffix}`,
    publicTableBillSchema
  );
}

export async function uploadAdminProductImage(
  outletId: string,
  accessToken: string,
  file: File
): Promise<UploadedImageResult> {
  const formData = new FormData();
  formData.append("file", file);

  const doUpload = async (token: string): Promise<Response> =>
    fetch(
      `${getApiBaseUrl()}/outlets/${encodeURIComponent(outletId)}/admin/uploads/product-image`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
        cache: "no-store",
      }
    );

  let res = await doUpload(accessToken);
  if (res.status === 401) {
    const freshToken = await performSingleFlightRefresh();
    if (freshToken) {
      res = await doUpload(freshToken);
    }
  }

  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }

  if (!res.ok) {
    const parsedErr = apiErrorEnvelopeSchema.safeParse(body);
    if (parsedErr.success) {
      throw new ApiClientError(
        res.status,
        parsedErr.data.error.code,
        parsedErr.data.error.message
      );
    }
    throw new ApiClientError(res.status, "UPLOAD_ERROR", "Gagal mengunggah foto menu.");
  }

  const envelope = z.object({ data: uploadedImageResultSchema }).safeParse(body);
  if (!envelope.success) {
    throw new ApiClientError(500, "SCHEMA_MISMATCH", "Respons upload foto tidak valid.");
  }
  return envelope.data.data;
}

export async function fetchAdminModifierGroups(
  outletId: string,
  accessToken: string
): Promise<ModifierGroup[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/modifier-groups`,
    z.array(modifierGroupSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function createAdminModifierGroup(
  outletId: string,
  accessToken: string,
  payload: {
    name: string;
    selection_type: "SINGLE" | "MULTI";
    min_select: number;
    max_select: number;
    is_required: boolean;
    sort_order?: number;
  }
): Promise<ModifierGroup> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/modifier-groups`,
    modifierGroupSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteAdminModifierGroup(
  outletId: string,
  groupId: string,
  accessToken: string
): Promise<{ deleted: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/modifier-groups/${encodeURIComponent(groupId)}`,
    z.object({ deleted: z.boolean() }),
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function createAdminModifier(
  outletId: string,
  groupId: string,
  accessToken: string,
  payload: {
    name: string;
    price_delta_idr: number;
    is_available: boolean;
    sort_order?: number;
  }
): Promise<ModifierItem> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/modifier-groups/${encodeURIComponent(groupId)}/modifiers`,
    modifierItemSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function toggleAdminModifier(
  outletId: string,
  modifierId: string,
  accessToken: string,
  isAvailable: boolean
): Promise<ModifierItem> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/modifiers/${encodeURIComponent(modifierId)}`,
    modifierItemSchema,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ is_available: isAvailable }),
    }
  );
}

export async function deleteAdminModifier(
  outletId: string,
  modifierId: string,
  accessToken: string
): Promise<{ deleted: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/modifiers/${encodeURIComponent(modifierId)}`,
    z.object({ deleted: z.boolean() }),
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function setAdminProductModifierGroups(
  outletId: string,
  productId: string,
  accessToken: string,
  modifierGroupIds: string[]
): Promise<{ updated: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/products/${encodeURIComponent(productId)}/modifier-groups`,
    z.object({ updated: z.boolean() }),
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ modifier_group_ids: modifierGroupIds }),
    }
  );
}

export async function fetchAdminStaff(
  outletId: string,
  accessToken: string
): Promise<StaffMember[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/staff`,
    z.array(staffMemberSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function createAdminStaff(
  outletId: string,
  accessToken: string,
  payload: {
    full_name: string;
    email: string;
    password: string;
    role: "owner" | "manager" | "cashier" | "kitchen" | "vendor" | "waiter";
    assigned_station_id?: string | null;
    vendor_id?: string | null;
    manager_pin?: string;
  }
): Promise<StaffMember> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/staff`,
    staffMemberSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function updateAdminStaff(
  outletId: string,
  userId: string,
  accessToken: string,
  payload: {
    full_name: string;
    role: "owner" | "manager" | "cashier" | "kitchen" | "vendor" | "waiter";
    assigned_station_id?: string | null;
    vendor_id?: string | null;
    is_active: boolean;
    new_password?: string;
    new_manager_pin?: string;
  }
): Promise<StaffMember> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/staff/${encodeURIComponent(userId)}`,
    staffMemberSchema,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchSuperadminOverview(
  accessToken: string
): Promise<SuperadminOverview> {
  return requestValidated("/superadmin/overview", superadminOverviewSchema, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export async function createSuperadminTenant(
  accessToken: string,
  payload: {
    name: string;
    slug: string;
    subscription_plan: "STARTER" | "PRO" | "ENTERPRISE";
    max_outlets: number;
  }
): Promise<SuperadminTenant> {
  return requestValidated("/superadmin/tenants", superadminTenantSchema, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(payload),
  });
}

export async function onboardSuperadminOutlet(
  accessToken: string,
  payload: {
    tenant_id: string;
    name: string;
    slug: string;
    address?: string;
    phone?: string;
    operation_mode:
      | "QSR_PAY_FIRST"
      | "CAFE_ORDER_AHEAD"
      | "RESTO_OPEN_BILL"
      | "FOODCOURT_MULTI_TENANT";
    brand_primary_hex?: string;
    owner_name?: string;
    owner_email?: string;
    owner_password?: string;
  }
): Promise<SuperadminOutlet> {
  return requestValidated("/superadmin/outlets", superadminOutletSchema, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify(payload),
  });
}

export async function validatePublicVoucher(
  slug: string,
  payload: { code: string; subtotal_idr: number }
): Promise<ValidateVoucherResponse> {
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/vouchers/validate`,
    validateVoucherResponseSchema,
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchPublicAutoPromo(
  slug: string,
  subtotalIdr: number
): Promise<ValidateVoucherResponse | null> {
  return requestValidated(
    `/public/outlets/${encodeURIComponent(slug)}/vouchers/auto?subtotal_idr=${Math.max(0, Math.floor(subtotalIdr))}`,
    validateVoucherResponseSchema.nullable()
  );
}

export async function fetchAdminVouchers(
  outletId: string,
  accessToken: string
): Promise<VoucherView[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/vouchers`,
    z.array(voucherSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function createAdminVoucher(
  outletId: string,
  accessToken: string,
  payload: {
    code: string;
    name: string;
    discount_type: "PERCENT" | "FIXED_IDR";
    discount_value: number;
    max_discount_idr: number;
    min_order_idr: number;
    usage_limit: number;
    is_active: boolean;
    auto_apply?: boolean;
    happy_hour_start?: string;
    happy_hour_end?: string;
  }
): Promise<VoucherView> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/vouchers`,
    voucherSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function updateAdminVoucher(
  outletId: string,
  voucherId: string,
  accessToken: string,
  payload: {
    code: string;
    name: string;
    discount_type: "PERCENT" | "FIXED_IDR";
    discount_value: number;
    max_discount_idr: number;
    min_order_idr: number;
    usage_limit: number;
    is_active: boolean;
    auto_apply?: boolean;
    happy_hour_start?: string;
    happy_hour_end?: string;
  }
): Promise<VoucherView> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/vouchers/${encodeURIComponent(voucherId)}`,
    voucherSchema,
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteAdminVoucher(
  outletId: string,
  voucherId: string,
  accessToken: string
): Promise<{ deleted: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/vouchers/${encodeURIComponent(voucherId)}`,
    z.object({ deleted: z.boolean() }),
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function createAdminCategory(
  outletId: string,
  accessToken: string,
  payload: { name: string; sort_order?: number; vendor_id?: string | null }
): Promise<unknown> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/categories`,
    z.unknown(),
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function updateAdminCategory(
  outletId: string,
  categoryId: string,
  accessToken: string,
  payload: { name: string; sort_order: number; is_active: boolean }
): Promise<unknown> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/categories/${encodeURIComponent(categoryId)}`,
    z.unknown(),
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function deleteAdminCategory(
  outletId: string,
  categoryId: string,
  accessToken: string
): Promise<{ deleted: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/categories/${encodeURIComponent(categoryId)}`,
    z.object({ deleted: z.boolean() }),
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function deleteAdminTable(
  outletId: string,
  tableId: string,
  accessToken: string
): Promise<{ deleted: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/tables/${encodeURIComponent(tableId)}`,
    z.object({ deleted: z.boolean() }),
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function deleteAdminPrinter(
  outletId: string,
  printerId: string,
  accessToken: string
): Promise<{ deleted: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/printers/${encodeURIComponent(printerId)}`,
    z.object({ deleted: z.boolean() }),
    {
      method: "DELETE",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function updatePOSOrderIntake(
  outletId: string,
  accessToken: string,
  payload: { accepting_qr_orders: boolean; pause_reason?: string }
): Promise<OutletSettings> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/pos/order-intake`,
    outletSettingsSchema,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchOwnerMultiOutlets(
  accessToken: string
): Promise<OwnerMultiOutletSummary> {
  return requestValidated("/owner/outlets", ownerMultiOutletSchema, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export async function fetchVendorDashboard(
  accessToken: string
): Promise<VendorPortalDashboard> {
  return requestValidated("/vendor/dashboard", vendorPortalDashboardSchema, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

export async function updateVendorProductStock(
  productId: string,
  accessToken: string,
  payload: { track_stock: boolean; daily_stock: number; is_available: boolean }
): Promise<VendorProductItem> {
  return requestValidated(
    `/vendor/products/${encodeURIComponent(productId)}/stock`,
    vendorProductItemSchema,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function updateAdminBranding(
  outletId: string,
  accessToken: string,
  payload: {
    brand_primary_hex?: string;
    logo_url?: string;
    cover_image_url?: string;
    theme_preset?: "CLASSIC" | "ESPRESSO" | "MATCHA" | "TERRACOTTA";
    instagram_handle?: string;
    wifi_ssid?: string;
    wifi_password?: string;
    tax_label?: string;
    stamp_card?: {
      enabled: boolean;
      target_stamps: number;
      reward_text: string;
    };
  }
): Promise<BrandingUpdateResult> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/branding`,
    brandingUpdateResultSchema,
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchAdminCustomers(
  outletId: string,
  accessToken: string
): Promise<CustomerSummary[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/customers`,
    z.array(customerSummarySchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function anonymizeAdminCustomer(
  outletId: string,
  customerId: string,
  accessToken: string
): Promise<CustomerSummary> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/admin/customers/${encodeURIComponent(customerId)}/anonymize`,
    customerSummarySchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

// =========================================================================
// Saung & Lesehan Fase S2: Waiter Portal, Checker/Expediter, Weight & 1-Tap 86
// =========================================================================

export type OperationalScope = "pos" | "waiter" | "kds";

export async function fetchScopedBootstrap(
  outletId: string,
  accessToken: string,
  scope: "pos" | "waiter" = "waiter"
): Promise<PublicBootstrap> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/${scope}/bootstrap`,
    publicBootstrapSchema,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function fetchScopedCatalog(
  outletId: string,
  accessToken: string,
  scope: OperationalScope = "waiter"
): Promise<PublicCatalog> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/${scope}/catalog`,
    publicCatalogSchema,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function quickToggleProduct86(
  outletId: string,
  productId: string,
  accessToken: string,
  payload: { is_available: boolean; restock_qty?: number },
  scope: OperationalScope = "kds"
): Promise<unknown> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/${scope}/products/${encodeURIComponent(productId)}/availability`,
    z.unknown(),
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchWaiterTables(
  outletId: string,
  accessToken: string
): Promise<POSTableView[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/tables`,
    z.array(posTableViewSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function openWaiterTableSession(
  outletId: string,
  tableId: string,
  guestCount: number,
  accessToken: string,
  options?: { down_payment_idr?: number; guest_notes?: string }
): Promise<TableSession> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/tables/${encodeURIComponent(tableId)}/open-session`,
    tableSessionSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({
        guest_count: guestCount,
        down_payment_idr: options?.down_payment_idr ?? 0,
        guest_notes: options?.guest_notes ?? "",
      }),
    }
  );
}

export async function markWaiterTableClean(
  outletId: string,
  tableId: string,
  accessToken: string
): Promise<DiningTable> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/tables/${encodeURIComponent(tableId)}/mark-clean`,
    diningTableSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function cancelWaiterTableSession(
  outletId: string,
  sessionId: string,
  accessToken: string
): Promise<TableSession> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/table-sessions/${encodeURIComponent(sessionId)}/cancel`,
    tableSessionSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function moveWaiterTableSession(
  outletId: string,
  sessionId: string,
  targetTableId: string,
  accessToken: string
): Promise<TableSession> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/table-sessions/${encodeURIComponent(sessionId)}/move`,
    tableSessionSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ target_table_id: targetTableId }),
    }
  );
}

export async function updateWaiterTableDeposit(
  outletId: string,
  sessionId: string,
  payload: { down_payment_idr: number; guest_notes?: string },
  accessToken: string
): Promise<TableSession> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/table-sessions/${encodeURIComponent(sessionId)}/deposit`,
    tableSessionSchema,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(payload),
    }
  );
}

export async function fetchWaiterTableCalls(
  outletId: string,
  accessToken: string
): Promise<TableServiceCall[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/table-calls`,
    z.array(tableServiceCallSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function resolveWaiterTableCall(
  outletId: string,
  callId: string,
  accessToken: string
): Promise<TableServiceCall> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/table-calls/${encodeURIComponent(callId)}/resolve`,
    tableServiceCallSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export interface CreateWaiterOrderPayload {
  table_id?: string | null;
  table_session_id?: string | null;
  customer_name?: string;
  customer_phone?: string;
  items: Array<{
    product_id: string;
    quantity: number;
    weight_grams?: number;
    weight_confirmed?: boolean;
    modifier_ids: string[];
    notes: string;
  }>;
}

export async function createWaiterOrder(
  outletId: string,
  accessToken: string,
  payload: CreateWaiterOrderPayload,
  idempotencyKey: string
): Promise<OrderDetail> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/orders`,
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

export async function printWaiterProforma(
  outletId: string,
  orderId: string,
  accessToken: string
): Promise<PrintProformaResult> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/orders/${encodeURIComponent(orderId)}/print-proforma`,
    printProformaResultSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function printWaiterChecker(
  outletId: string,
  orderId: string,
  accessToken: string,
  batchNo = 0
): Promise<{ queued: boolean }> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/waiter/orders/${encodeURIComponent(orderId)}/print-checker`,
    reprintResultSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ batch_no: batchNo }),
    }
  );
}

export async function fetchExpediterBoard(
  outletId: string,
  accessToken: string,
  scope: "pos" | "waiter" = "waiter"
): Promise<ExpediterOrderView[]> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/${scope}/expediter`,
    z.array(expediterOrderViewSchema),
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
}

export async function toggleOrderItemServed(
  outletId: string,
  orderId: string,
  itemId: string,
  served: boolean,
  accessToken: string,
  scope: "pos" | "waiter" = "waiter"
): Promise<OrderDetail> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/${scope}/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/served`,
    orderDetailSchema,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ served }),
    }
  );
}

export async function markOrderAllItemsServed(
  outletId: string,
  orderId: string,
  accessToken: string,
  scope: "pos" | "waiter" = "waiter"
): Promise<OrderDetail> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/${scope}/orders/${encodeURIComponent(orderId)}/serve-all`,
    orderDetailSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
}

export async function updateOrderItemWeight(
  outletId: string,
  orderId: string,
  itemId: string,
  weightGrams: number,
  accessToken: string,
  scope: OperationalScope = "waiter"
): Promise<OrderDetail> {
  return requestValidated(
    `/outlets/${encodeURIComponent(outletId)}/${scope}/orders/${encodeURIComponent(orderId)}/items/${encodeURIComponent(itemId)}/weight`,
    orderDetailSchema,
    {
      method: "PATCH",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: JSON.stringify({ weight_grams: weightGrams }),
    }
  );
}

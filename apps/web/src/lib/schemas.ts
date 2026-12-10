import { z } from "zod";

export const outletSettingsSchema = z.object({
  operation_mode: z.enum([
    "QSR_PAY_FIRST",
    "CAFE_ORDER_AHEAD",
    "RESTO_OPEN_BILL",
    "FOODCOURT_MULTI_TENANT",
  ]),
  billing_mode: z.enum(["PAY_FIRST", "OPEN_BILL"]),
  table_session_mode: z.enum(["STATIC_QR", "DYNAMIC_SESSION_QR"]),
  allow_order_ahead_pickup: z.boolean(),
  require_customer_whatsapp: z.boolean(),
  tax_pb1_bps: z.number().int(),
  service_charge_bps: z.number().int(),
  tax_inclusive: z.boolean(),
  rounding_unit: z.number().int(),
  qris_expiry_minutes: z.number().int(),
  ayce_rules: z
    .object({
      enabled: z.boolean(),
      session_duration_minutes: z.number().int(),
      cooldown_minutes: z.number().int(),
      max_items_per_batch: z.number().int(),
    })
    .optional(),
  foodcourt_rules: z
    .object({
      enabled: z.boolean(),
      default_commission_bps: z.number().int(),
    })
    .optional(),
  kds_thresholds: z.object({
    warning_minutes: z.number().int(),
    critical_minutes: z.number().int(),
  }),
  receipt_footer_text: z.string(),
  accepting_qr_orders: z.boolean().optional(),
  pause_reason: z.string().optional(),
  operating_hours: z
    .object({
      enabled: z.boolean(),
      open_time: z.string(),
      close_time: z.string(),
    })
    .optional(),
  loyalty_redeem_idr_per_point: z.number().int().optional(),
  tax_label: z.string().optional(),
  cover_image_url: z.string().optional(),
  theme_preset: z.string().optional(),
  instagram_handle: z.string().optional(),
  wifi_ssid: z.string().optional(),
  wifi_password: z.string().optional(),
  stamp_card: z
    .object({
      enabled: z.boolean(),
      target_stamps: z.number().int(),
      reward_text: z.string(),
    })
    .optional(),
});

export const storeOrderStatusSchema = z.object({
  is_open: z.boolean(),
  accepting_qr_orders: z.boolean(),
  reason: z.string().optional(),
});

export const publicOutletInfoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  timezone: z.string(),
  address: z.string(),
  phone: z.string(),
  brand_primary_hex: z.string(),
  logo_url: z.string(),
});

export const publicTableInfoSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  label: z.string(),
  area: z.string(),
  session_id: z.string().uuid().optional(),
  session_token: z.string().optional(),
});

export const publicBootstrapSchema = z.object({
  outlet: publicOutletInfoSchema,
  settings: outletSettingsSchema,
  store_status: storeOrderStatusSchema.optional(),
  table: publicTableInfoSchema.optional(),
});

export const modifierItemSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  price_delta_idr: z.number().int(),
  is_available: z.boolean(),
  sort_order: z.number().int(),
});

export const modifierGroupSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  selection_type: z.enum(["SINGLE", "MULTI"]),
  min_select: z.number().int(),
  max_select: z.number().int(),
  is_required: z.boolean(),
  sort_order: z.number().int(),
  modifiers: z.array(modifierItemSchema),
});

export const productViewSchema = z.object({
  id: z.string().uuid(),
  category_id: z.string().uuid(),
  station_id: z.string().uuid().nullable().optional(),
  vendor_id: z.string().uuid().nullable().optional(),
  sku: z.string(),
  name: z.string(),
  description: z.string(),
  image_webp_url: z.string(),
  price_idr: z.number().int(),
  cost_idr: z.number().int().optional().default(0),
  track_stock: z.boolean(),
  daily_stock: z.number().int(),
  is_available: z.boolean(),
  is_upsell_recommended: z.boolean(),
  sort_order: z.number().int(),
  pricing_unit: z.enum(["PORTION", "PER_100G"]).optional().default("PORTION"),
  default_weight_grams: z.number().int().optional().default(0),
  min_weight_grams: z.number().int().optional().default(0),
  weight_step_grams: z.number().int().optional().default(100),
  modifier_groups: z.array(modifierGroupSchema),
});

export const categoryViewSchema = z.object({
  id: z.string().uuid(),
  vendor_id: z.string().uuid().nullable().optional(),
  name: z.string(),
  sort_order: z.number().int(),
});

export const publicVendorSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  commission_bps: z.number().int(),
});

export const publicCatalogSchema = z.object({
  outlet_id: z.string().uuid(),
  vendors: z.array(publicVendorSchema).default([]),
  categories: z.array(categoryViewSchema),
  products: z.array(productViewSchema),
  upsell_products: z.array(productViewSchema),
  generated_at: z.string(),
});

export const orderItemModifierSchema = z.object({
  id: z.string().uuid(),
  modifier_id: z.string().uuid(),
  modifier_group_name: z.string(),
  modifier_name: z.string(),
  price_delta_idr: z.number().int(),
});

export const orderItemViewSchema = z.object({
  id: z.string().uuid(),
  product_id: z.string().uuid(),
  product_name: z.string(),
  batch_no: z.number().int().optional().default(1),
  pricing_unit: z.enum(["PORTION", "PER_100G"]).optional().default("PORTION"),
  weight_grams: z.number().int().optional().default(0),
  weight_confirmed: z.boolean().optional().default(true),
  unit_price_idr: z.number().int(),
  modifier_total_idr: z.number().int(),
  quantity: z.number().int(),
  line_total_idr: z.number().int(),
  notes: z.string(),
  status: z.string(),
  served_at: z.string().nullable().optional(),
  modifiers: z.array(orderItemModifierSchema),
});

export const paymentViewSchema = z.object({
  id: z.string().uuid(),
  method: z.string(),
  provider: z.string(),
  status: z.string(),
  amount_idr: z.number().int(),
  external_reference_id: z.string(),
  qris_string: z.string().optional(),
  qris_expires_at: z.string().nullable().optional(),
  paid_at: z.string().nullable().optional(),
});

export const kitchenTicketViewSchema = z.object({
  id: z.string().uuid(),
  station_id: z.string().uuid(),
  station_name: z.string(),
  station_code: z.string(),
  status: z.string(),
  sequence_id: z.number().int(),
  queued_at: z.string(),
  ready_at: z.string().nullable().optional(),
});

export const orderDetailSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  order_number: z.string(),
  queue_number: z.number().int(),
  order_channel: z.string(),
  billing_mode: z.string(),
  status: z.string(),
  payment_status: z.string(),
  table_label: z.string().optional(),
  customer_name: z.string().optional(),
  customer_phone: z.string().optional(),
  pickup_eta_at: z.string().nullable().optional(),
  subtotal_idr: z.number().int(),
  discount_idr: z.number().int(),
  voucher_code: z.string().optional(),
  loyalty_points_redeemed: z.number().int().optional(),
  loyalty_discount_idr: z.number().int().optional(),
  service_charge_idr: z.number().int(),
  tax_pb1_idr: z.number().int(),
  rounding_idr: z.number().int(),
  grand_total_idr: z.number().int(),
  paid_total_idr: z.number().int(),
  created_at: z.string(),
  paid_at: z.string().nullable().optional(),
  items: z.array(orderItemViewSchema),
  payment: paymentViewSchema.nullable().optional(),
  kitchen_tickets: z.array(kitchenTicketViewSchema),
});

export const checkoutFormSchema = z.object({
  customerName: z.string().trim().max(100, "Nama maksimal 100 karakter"),
  customerPhone: z.string().trim().max(25, "Nomor WhatsApp terlalu panjang"),
});

export const apiErrorEnvelopeSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});

export const userProfileSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid().nullable().optional(),
  outlet_id: z.string().uuid().nullable().optional(),
  assigned_station_id: z.string().uuid().nullable().optional(),
  vendor_id: z.string().uuid().nullable().optional(),
  full_name: z.string(),
  email: z.string().email(),
  role: z.enum(["superadmin", "owner", "manager", "cashier", "kitchen", "vendor", "waiter"]),
});

export const tokenPairSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  expires_in_sec: z.number().int(),
  user: userProfileSchema,
});

export const kitchenStationSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  vendor_id: z.string().uuid().nullable().optional(),
  name: z.string(),
  code: z.string(),
  sort_order: z.number().int(),
  is_active: z.boolean(),
});

export const kdsTicketModifierSchema = z.object({
  group_name: z.string(),
  name: z.string(),
});

export const kdsTicketItemSchema = z.object({
  order_item_id: z.string().uuid(),
  product_id: z.string().uuid(),
  product_name: z.string(),
  quantity: z.number().int(),
  pricing_unit: z.enum(["PORTION", "PER_100G"]).optional().default("PORTION"),
  weight_grams: z.number().int().optional().default(0),
  weight_confirmed: z.boolean().optional().default(true),
  served_at: z.string().nullable().optional(),
  notes: z.string(),
  status: z.string(),
  modifiers: z.array(kdsTicketModifierSchema),
});

export const kdsTicketCardSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  order_id: z.string().uuid(),
  order_number: z.string(),
  order_channel: z.string(),
  customer_name: z.string(),
  station_id: z.string().uuid(),
  station_name: z.string(),
  station_code: z.string(),
  batch_no: z.number().int(),
  queue_number: z.number().int(),
  table_label: z.string(),
  status: z.enum(["QUEUED", "COOKING", "READY", "SERVED", "CANCELLED"]),
  sequence_id: z.number().int(),
  queued_at: z.string(),
  cooking_started_at: z.string().nullable().optional(),
  ready_at: z.string().nullable().optional(),
  items: z.array(kdsTicketItemSchema),
});

export const kdsBoardResponseSchema = z.object({
  outlet_id: z.string().uuid(),
  latest_sequence_id: z.number().int(),
  print_agent_online: z.boolean(),
  thresholds: z.object({
    warning_minutes: z.number().int(),
    critical_minutes: z.number().int(),
  }),
  stations: z.array(kitchenStationSchema),
  tickets: z.array(kdsTicketCardSchema),
});

export const queueDisplayEntrySchema = z.object({
  order_number: z.string(),
  queue_number: z.number().int(),
  table_label: z.string().optional(),
  customer_name: z.string().optional(),
  order_channel: z.string(),
  updated_at: z.string(),
});

export const queueDisplayResponseSchema = z.object({
  outlet_id: z.string().uuid(),
  outlet_name: z.string(),
  outlet_slug: z.string(),
  latest_sequence_id: z.number().int(),
  preparing: z.array(queueDisplayEntrySchema),
  ready: z.array(queueDisplayEntrySchema),
});

export const shiftCashMovementSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  shift_id: z.string().uuid(),
  movement_type: z.enum(["CASH_IN", "CASH_OUT"]),
  amount_idr: z.number().int(),
  reason: z.string(),
  created_by_user_id: z.string().uuid(),
  created_at: z.string(),
});

export const shiftSummarySchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  cashier_user_id: z.string().uuid(),
  status: z.enum(["OPEN", "CLOSED"]),
  opening_cash_idr: z.number().int(),
  cash_sales_idr: z.number().int(),
  cash_in_idr: z.number().int(),
  cash_out_idr: z.number().int(),
  expected_cash_idr: z.number().int(),
  actual_cash_idr: z.number().int().nullable().optional(),
  variance_cash_idr: z.number().int().nullable().optional(),
  notes: z.string(),
  opened_at: z.string(),
  closed_at: z.string().nullable().optional(),
  movements: z.array(shiftCashMovementSchema),
});

export const diningTableSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  code: z.string(),
  label: z.string(),
  area: z.string(),
  capacity: z.number().int(),
  static_qr_token: z.string(),
  cleaning_status: z.enum(["CLEAN", "NEEDS_CLEANING"]).optional().default("CLEAN"),
  is_active: z.boolean(),
});

export const tableSessionSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  table_id: z.string().uuid(),
  session_token: z.string(),
  pin_code: z.string(),
  status: z.enum(["OPEN", "MERGED", "CLOSED", "CANCELLED"]),
  merged_into_session_id: z.string().uuid().nullable().optional(),
  guest_count: z.number().int(),
  down_payment_idr: z.number().int().optional().default(0),
  dp_applied_idr: z.number().int().optional().default(0),
  guest_notes: z.string().optional().default(""),
  opened_by_user_id: z.string().uuid().nullable().optional(),
  opened_at: z.string(),
  closed_at: z.string().nullable().optional(),
  expires_at: z.string().nullable().optional(),
});

export const posTableViewSchema = z.object({
  table: diningTableSchema,
  status: z.enum(["AVAILABLE", "OCCUPIED", "NEEDS_CLEANING"]),
  active_session: tableSessionSchema.nullable().optional(),
  active_orders: z.array(orderDetailSchema),
  total_due_idr: z.number().int(),
  unapplied_dp_idr: z.number().int().optional().default(0),
  open_calls_count: z.number().int().optional().default(0),
});

export const tableServiceCallSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  table_id: z.string().uuid(),
  table_session_id: z.string().uuid().nullable().optional(),
  table_label: z.string(),
  call_type: z.enum([
    "CALL_WAITER",
    "REQUEST_BILL",
    "CUTLERY_REFILL",
    "CLEAR_TABLE",
  ]),
  note: z.string(),
  status: z.enum(["OPEN", "RESOLVED"]),
  created_at: z.string(),
  resolved_at: z.string().nullable().optional(),
});

export const printProformaResultSchema = z.object({
  queued: z.boolean(),
  print_count: z.number().int(),
});

export const expediterOrderViewSchema = z.object({
  order: orderDetailSchema,
  table_area: z.string().optional().default(""),
  total_active_items: z.number().int(),
  served_items_count: z.number().int(),
  unconfirmed_weight_count: z.number().int(),
  all_served: z.boolean(),
});

export const splitPOSOrderResultSchema = z.object({
  parent_order: orderDetailSchema,
  child_order: orderDetailSchema,
});

export const syncOfflineOrderEntrySchema = z.object({
  offline_client_id: z.string(),
  already_synced: z.boolean(),
  order: orderDetailSchema.nullable().optional(),
  error: z.string().optional(),
});

export const reprintResultSchema = z.object({
  queued: z.boolean(),
});

export const pointLedgerSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  customer_id: z.string().uuid(),
  order_id: z.string().uuid().nullable().optional(),
  delta_points: z.number().int(),
  reason: z.string(),
  created_at: z.string(),
});

export const publicLoyaltySchema = z.object({
  found: z.boolean(),
  phone_e164: z.string(),
  name: z.string(),
  points_balance: z.number().int(),
  stamps_count: z.number().int().optional().default(0),
  stamp_card_enabled: z.boolean().optional().default(false),
  stamp_target: z.number().int().optional().default(10),
  stamp_reward_text: z.string().optional().default(""),
  recent_ledgers: z.array(pointLedgerSchema),
});

export const customerSummarySchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  phone_masked: z.string(),
  points_balance: z.number().int(),
  stamps_count: z.number().int(),
  is_anonymized: z.boolean(),
  anonymized_at: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const brandingUpdateResultSchema = z.object({
  outlet: publicOutletInfoSchema,
  settings: outletSettingsSchema,
});

// =========================================================================
// Phase 4: Food Court Multi-Tenant & Back-Office Admin Analytics Schemas
// =========================================================================

export const foodcourtVendorSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  commission_bps: z.number().int(),
  bank_account_info: z.record(z.string(), z.unknown()).optional(),
  is_active: z.boolean(),
  created_at: z.string(),
  updated_at: z.string(),
});

export const vendorLedgerSummarySchema = z.object({
  vendor_id: z.string().uuid(),
  vendor_name: z.string(),
  vendor_slug: z.string(),
  commission_bps: z.number().int(),
  tx_count: z.number().int(),
  total_gross_idr: z.number().int(),
  total_commission_idr: z.number().int(),
  total_net_vendor_idr: z.number().int(),
  unsettled_net_idr: z.number().int(),
  settled_net_idr: z.number().int(),
});

export const ledgerEntrySchema = z.object({
  id: z.string().uuid(),
  vendor_id: z.string().uuid(),
  vendor_name: z.string(),
  vendor_slug: z.string(),
  order_id: z.string().uuid(),
  order_number: z.string(),
  payment_id: z.string().uuid(),
  gross_amount_idr: z.number().int(),
  commission_bps: z.number().int(),
  commission_idr: z.number().int(),
  net_vendor_idr: z.number().int(),
  settlement_status: z.enum(["UNSETTLED", "SETTLED"]),
  settled_at: z.string().nullable().optional(),
  created_at: z.string(),
});

export const foodcourtLedgerReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  total_gross_idr: z.number().int(),
  total_commission_idr: z.number().int(),
  total_net_vendor_idr: z.number().int(),
  total_unsettled_idr: z.number().int(),
  total_settled_idr: z.number().int(),
  vendors: z.array(vendorLedgerSummarySchema),
  entries: z.array(ledgerEntrySchema),
});

export const settleLedgerResultSchema = z.object({
  vendor_id: z.string().uuid(),
  settled_count: z.number().int(),
});

export const salesReportSchema = z.object({
  from: z.string(),
  to: z.string(),
  total_orders: z.number().int(),
  paid_orders: z.number().int(),
  gross_sales_idr: z.number().int(),
  subtotal_sales_idr: z.number().int(),
  total_discount_idr: z.number().int(),
  total_service_charge_idr: z.number().int(),
  total_tax_pb1_idr: z.number().int(),
  total_cogs_idr: z.number().int().optional().default(0),
  gross_profit_idr: z.number().int().optional().default(0),
  gross_margin_bps: z.number().int().optional().default(0),
  average_order_value_idr: z.number().int(),
  void_count: z.number().int(),
  void_amount_idr: z.number().int(),
  tax_label: z.string().optional().default("PB1"),
  payment_methods: z.array(
    z.object({
      method: z.string(),
      tx_count: z.number().int(),
      total_amount_idr: z.number().int(),
    })
  ),
  top_products: z.array(
    z.object({
      product_id: z.string().uuid(),
      product_name: z.string(),
      total_qty: z.number().int(),
      total_revenue_idr: z.number().int(),
    })
  ),
  daily_trend: z.array(
    z.object({
      sale_date: z.string(),
      order_count: z.number().int(),
      gross_sales_idr: z.number().int(),
    })
  ),
  kds_metrics: z
    .array(
      z.object({
        station_id: z.string().uuid(),
        station_name: z.string(),
        completed_tickets: z.number().int(),
        avg_prep_seconds: z.number().int(),
        overdue_tickets: z.number().int(),
      })
    )
    .optional()
    .default([]),
  daily_tax_summary: z
    .array(
      z.object({
        tax_date: z.string(),
        paid_orders: z.number().int(),
        subtotal_idr: z.number().int(),
        discount_idr: z.number().int(),
        service_charge_idr: z.number().int(),
        tax_pb1_idr: z.number().int(),
        rounding_idr: z.number().int(),
        grand_total_idr: z.number().int(),
      })
    )
    .optional()
    .default([]),
});

export const paymentConfigSummarySchema = z.object({
  provider: z.string(),
  is_production: z.boolean(),
  is_active: z.boolean(),
  has_server_key: z.boolean(),
  server_key_last4: z.string().optional(),
  has_webhook_token: z.boolean(),
  qris_acquirer: z.string(),
});

export const wahaConfigSummarySchema = z.object({
  is_enabled: z.boolean(),
  api_url: z.string(),
  session_name: z.string(),
  has_api_key: z.boolean(),
});

export const shiftReportRowSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  cashier_user_id: z.string().uuid(),
  status: z.string(),
  opening_cash_idr: z.number().int(),
  expected_cash_idr: z.number().int(),
  actual_cash_idr: z.number().int().nullable().optional(),
  variance_cash_idr: z.number().int().nullable().optional(),
  notes: z.string(),
  opened_at: z.string(),
  closed_at: z.string().nullable().optional(),
  cashier_name: z.string(),
  cashier_email: z.string(),
});

export const voidAuditRowSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  order_id: z.string().uuid(),
  order_item_id: z.string().uuid().nullable().optional(),
  action_type: z.string(),
  amount_idr: z.number().int(),
  reason: z.string(),
  requested_by_user_id: z.string().uuid(),
  authorized_by_manager_id: z.string().uuid(),
  created_at: z.string(),
  requested_by_name: z.string(),
  authorized_by_name: z.string(),
  order_number: z.string(),
});

export const printAgentSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  name: z.string(),
  status: z.string(),
  app_version: z.string(),
  last_heartbeat_at: z.string().nullable().optional(),
  created_at: z.string(),
});

export const createPrintAgentResultSchema = z.object({
  agent: printAgentSchema,
  agent_key: z.string(),
});

export const printerSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  print_agent_id: z.string().uuid().nullable().optional(),
  station_id: z.string().uuid().nullable().optional(),
  name: z.string(),
  role: z.string(),
  connection_type: z.string(),
  connection_target: z.string(),
  paper_width_mm: z.number().int(),
  copies: z.number().int(),
  is_active: z.boolean(),
});

export const publicTableBillOrderSchema = z.object({
  id: z.string().uuid(),
  order_number: z.string(),
  queue_number: z.number().int(),
  status: z.string(),
  payment_status: z.string(),
  subtotal_idr: z.number().int(),
  discount_idr: z.number().int().optional().default(0),
  service_charge_idr: z.number().int(),
  tax_pb1_idr: z.number().int(),
  rounding_idr: z.number().int(),
  grand_total_idr: z.number().int(),
  paid_total_idr: z.number().int(),
  created_at: z.string(),
  items: z.array(orderItemViewSchema),
  kitchen_tickets: z.array(kitchenTicketViewSchema).optional().default([]),
});

export const publicTableBillSchema = z.object({
  has_active_session: z.boolean(),
  table_label: z.string().optional(),
  tax_label: z.string().optional().default("PB1"),
  session_id: z.string().uuid().nullable().optional(),
  down_payment_idr: z.number().int().optional().default(0),
  dp_applied_idr: z.number().int().optional().default(0),
  guest_notes: z.string().optional().default(""),
  total_items_count: z.number().int(),
  running_subtotal_idr: z.number().int(),
  running_discount_idr: z.number().int().optional().default(0),
  running_service_idr: z.number().int(),
  running_tax_pb1_idr: z.number().int(),
  running_grand_total_idr: z.number().int(),
  paid_total_idr: z.number().int(),
  remaining_due_idr: z.number().int(),
  orders: z.array(publicTableBillOrderSchema),
});

export const staffMemberSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid().nullable().optional(),
  assigned_station_id: z.string().uuid().nullable().optional(),
  vendor_id: z.string().uuid().nullable().optional(),
  full_name: z.string(),
  email: z.string().email(),
  role: z.string(),
  is_active: z.boolean(),
  has_manager_pin: z.boolean(),
  created_at: z.string(),
});

export const voucherSchema = z.object({
  id: z.string().uuid(),
  outlet_id: z.string().uuid(),
  code: z.string(),
  name: z.string(),
  discount_type: z.enum(["PERCENT", "FIXED_IDR"]),
  discount_value: z.number().int(),
  max_discount_idr: z.number().int(),
  min_order_idr: z.number().int(),
  usage_limit: z.number().int(),
  used_count: z.number().int(),
  starts_at: z.string().nullable().optional(),
  ends_at: z.string().nullable().optional(),
  is_active: z.boolean(),
  auto_apply: z.boolean().optional().default(false),
  happy_hour_start: z.string().optional().default(""),
  happy_hour_end: z.string().optional().default(""),
  created_at: z.string(),
});

export const validateVoucherResponseSchema = z.object({
  valid: z.boolean(),
  discount_idr: z.number().int(),
  message: z.string(),
  voucher: voucherSchema,
});

export const ownerOutletBranchSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  operation_mode: z.string(),
  paid_orders: z.number().int(),
  gross_sales_idr: z.number().int(),
});

export const ownerMultiOutletSchema = z.object({
  total_outlets: z.number().int(),
  combined_paid_orders: z.number().int(),
  combined_gross_sales_idr: z.number().int(),
  outlets: z.array(ownerOutletBranchSchema),
});

export const vendorProductItemSchema = z.object({
  id: z.string().uuid(),
  sku: z.string(),
  name: z.string(),
  price_idr: z.number().int(),
  image_webp_url: z.string(),
  track_stock: z.boolean(),
  daily_stock: z.number().int(),
  is_available: z.boolean(),
});

export const vendorPortalDashboardSchema = z.object({
  outlet_id: z.string().uuid(),
  outlet_name: z.string(),
  vendor: foodcourtVendorSchema,
  products: z.array(vendorProductItemSchema),
  ledger: foodcourtLedgerReportSchema,
});

export type VoucherView = z.infer<typeof voucherSchema>;
export type ValidateVoucherResponse = z.infer<typeof validateVoucherResponseSchema>;
export type OwnerOutletBranch = z.infer<typeof ownerOutletBranchSchema>;
export type OwnerMultiOutletSummary = z.infer<typeof ownerMultiOutletSchema>;
export type VendorProductItem = z.infer<typeof vendorProductItemSchema>;
export type VendorPortalDashboard = z.infer<typeof vendorPortalDashboardSchema>;

export const uploadedImageResultSchema = z.object({
  url: z.string(),
  mime_type: z.string(),
  size_bytes: z.number().int(),
});

export const superadminPlatformStatsSchema = z.object({
  total_tenants: z.number().int(),
  active_outlets: z.number().int(),
  active_users: z.number().int(),
  paid_orders_total: z.number().int(),
  gross_gmv_idr: z.number().int(),
});

export const superadminTenantSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  subscription_plan: z.string(),
  subscription_status: z.string(),
  max_outlets: z.number().int(),
  outlet_count: z.number().int(),
  created_at: z.string(),
});

export const superadminOutletSchema = z.object({
  id: z.string().uuid(),
  tenant_id: z.string().uuid(),
  tenant_name: z.string(),
  tenant_slug: z.string(),
  name: z.string(),
  slug: z.string(),
  address: z.string(),
  phone: z.string(),
  operation_mode: z.string(),
  billing_mode: z.string(),
  is_active: z.boolean(),
  created_at: z.string(),
});

export const superadminOverviewSchema = z.object({
  stats: superadminPlatformStatsSchema,
  tenants: z.array(superadminTenantSchema),
  outlets: z.array(superadminOutletSchema),
});

export type PublicTableBillOrder = z.infer<typeof publicTableBillOrderSchema>;
export type PublicTableBill = z.infer<typeof publicTableBillSchema>;
export type StaffMember = z.infer<typeof staffMemberSchema>;
export type UploadedImageResult = z.infer<typeof uploadedImageResultSchema>;
export type SuperadminPlatformStats = z.infer<typeof superadminPlatformStatsSchema>;
export type SuperadminTenant = z.infer<typeof superadminTenantSchema>;
export type SuperadminOutlet = z.infer<typeof superadminOutletSchema>;
export type SuperadminOverview = z.infer<typeof superadminOverviewSchema>;

export type PublicVendor = z.infer<typeof publicVendorSchema>;
export type FoodcourtVendor = z.infer<typeof foodcourtVendorSchema>;
export type VendorLedgerSummary = z.infer<typeof vendorLedgerSummarySchema>;
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;
export type FoodcourtLedgerReport = z.infer<typeof foodcourtLedgerReportSchema>;
export type SettleLedgerResult = z.infer<typeof settleLedgerResultSchema>;
export type SalesReport = z.infer<typeof salesReportSchema>;
export type PaymentConfigSummary = z.infer<typeof paymentConfigSummarySchema>;
export type WahaConfigSummary = z.infer<typeof wahaConfigSummarySchema>;
export type ShiftReportRow = z.infer<typeof shiftReportRowSchema>;
export type VoidAuditRow = z.infer<typeof voidAuditRowSchema>;
export type PrintAgentView = z.infer<typeof printAgentSchema>;
export type CreatePrintAgentResult = z.infer<typeof createPrintAgentResultSchema>;
export type PrinterView = z.infer<typeof printerSchema>;

export type OutletSettings = z.infer<typeof outletSettingsSchema>;
export type PublicOutletInfo = z.infer<typeof publicOutletInfoSchema>;
export type PublicTableInfo = z.infer<typeof publicTableInfoSchema>;
export type PublicBootstrap = z.infer<typeof publicBootstrapSchema>;
export type ModifierItem = z.infer<typeof modifierItemSchema>;
export type ModifierGroup = z.infer<typeof modifierGroupSchema>;
export type ProductView = z.infer<typeof productViewSchema>;
export type CategoryView = z.infer<typeof categoryViewSchema>;
export type PublicCatalog = z.infer<typeof publicCatalogSchema>;
export type OrderDetail = z.infer<typeof orderDetailSchema>;
export type KitchenTicketView = z.infer<typeof kitchenTicketViewSchema>;
export type UserProfile = z.infer<typeof userProfileSchema>;
export type TokenPair = z.infer<typeof tokenPairSchema>;
export type KitchenStation = z.infer<typeof kitchenStationSchema>;
export type KDSTicketCard = z.infer<typeof kdsTicketCardSchema>;
export type KDSBoardResponse = z.infer<typeof kdsBoardResponseSchema>;
export type QueueDisplayEntry = z.infer<typeof queueDisplayEntrySchema>;
export type QueueDisplayResponse = z.infer<typeof queueDisplayResponseSchema>;
export type ShiftCashMovement = z.infer<typeof shiftCashMovementSchema>;
export type ShiftSummary = z.infer<typeof shiftSummarySchema>;
export type DiningTable = z.infer<typeof diningTableSchema>;
export type TableSession = z.infer<typeof tableSessionSchema>;
export type POSTableView = z.infer<typeof posTableViewSchema>;
export type SplitPOSOrderResult = z.infer<typeof splitPOSOrderResultSchema>;
export type SyncOfflineOrderEntry = z.infer<typeof syncOfflineOrderEntrySchema>;
export type PublicLoyalty = z.infer<typeof publicLoyaltySchema>;
export type CustomerSummary = z.infer<typeof customerSummarySchema>;
export type BrandingUpdateResult = z.infer<typeof brandingUpdateResultSchema>;
export type TableServiceCall = z.infer<typeof tableServiceCallSchema>;
export type PrintProformaResult = z.infer<typeof printProformaResultSchema>;
export type ExpediterOrderView = z.infer<typeof expediterOrderViewSchema>;
export type OrderItemView = z.infer<typeof orderItemViewSchema>;

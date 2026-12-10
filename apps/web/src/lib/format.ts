const idrFormatter = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

/**
 * Centralized Indonesian Rupiah formatter mandated by docs/Rules.md.
 */
export function formatIDR(amount: number): string {
  const safeInt = Number.isFinite(amount) ? Math.trunc(amount) : 0;
  return idrFormatter.format(safeInt);
}

/**
 * Integer-only basis points percentage calculation mirroring Go money.ApplyBPS.
 */
export function applyBPS(amount: number, bps: number): number {
  const safeAmount = Math.max(0, Math.trunc(amount));
  const safeBps = Math.max(0, Math.trunc(bps));
  if (safeAmount === 0 || safeBps === 0) return 0;
  return Math.floor((safeAmount * safeBps + 5000) / 10000);
}

export function extractInclusiveBPS(amount: number, bps: number): number {
  const safeAmount = Math.max(0, Math.trunc(amount));
  const safeBps = Math.max(0, Math.trunc(bps));
  if (safeAmount === 0 || safeBps === 0) return 0;
  const denom = 10000 + safeBps;
  return Math.floor((safeAmount * safeBps + Math.floor(denom / 2)) / denom);
}

export function roundToUnit(amount: number, unit: number): { rounded: number; delta: number } {
  const safeAmount = Math.max(0, Math.trunc(amount));
  const safeUnit = Math.trunc(unit);
  if (safeUnit <= 1 || safeAmount === 0) {
    return { rounded: safeAmount, delta: 0 };
  }
  const rem = safeAmount % safeUnit;
  if (rem === 0) {
    return { rounded: safeAmount, delta: 0 };
  }
  const rounded = rem * 2 >= safeUnit ? safeAmount + (safeUnit - rem) : safeAmount - rem;
  return { rounded, delta: rounded - safeAmount };
}

export interface EstimatedTotalsInput {
  subtotalIDR: number;
  discountIDR?: number;
  serviceChargeBPS: number;
  taxPB1BPS: number;
  taxInclusive: boolean;
  roundingUnit: number;
}

export interface EstimatedTotals {
  subtotalIDR: number;
  discountIDR: number;
  serviceChargeIDR: number;
  taxPB1IDR: number;
  roundingIDR: number;
  grandTotalIDR: number;
}

export function calculateEstimatedTotals(input: EstimatedTotalsInput): EstimatedTotals {
  const subtotal = Math.max(0, Math.trunc(input.subtotalIDR));
  const discount = Math.min(subtotal, Math.max(0, Math.trunc(input.discountIDR ?? 0)));
  const netBase = Math.max(0, subtotal - discount);
  let serviceChargeIDR = 0;
  let taxPB1IDR = 0;
  let preRound = netBase;

  if (input.taxInclusive) {
    taxPB1IDR = extractInclusiveBPS(netBase, input.taxPB1BPS);
    const beforeTax = netBase - taxPB1IDR;
    serviceChargeIDR = extractInclusiveBPS(beforeTax, input.serviceChargeBPS);
    preRound = netBase;
  } else {
    serviceChargeIDR = applyBPS(netBase, input.serviceChargeBPS);
    taxPB1IDR = applyBPS(netBase + serviceChargeIDR, input.taxPB1BPS);
    preRound = netBase + serviceChargeIDR + taxPB1IDR;
  }

  const { rounded, delta } = roundToUnit(preRound, input.roundingUnit);
  return {
    subtotalIDR: subtotal,
    discountIDR: discount,
    serviceChargeIDR,
    taxPB1IDR,
    roundingIDR: delta,
    grandTotalIDR: rounded,
  };
}

/**
 * Exact integer IDR calculation for PER_100G (per ons) weighted items,
 * mirroring Go money.CalculateWeightedUnitPriceIDR: (pricePer100g * grams + 50) / 100.
 */
export function calculateWeightedUnitPriceIDR(
  pricePer100gIDR: number,
  weightGrams: number
): number {
  const p = Math.max(0, Math.trunc(pricePer100gIDR));
  const g = Math.max(0, Math.trunc(weightGrams));
  if (p === 0 || g === 0) return 0;
  return Math.floor((p * g + 50) / 100);
}

/**
 * Computes exact integer line total for either PORTION or PER_100G items.
 */
export function calculateItemLineTotalIDR(
  pricingUnit: "PORTION" | "PER_100G" | string,
  unitPriceIDR: number,
  modifierTotalIDR: number,
  quantity: number,
  weightGrams = 0
): number {
  const qty = Math.max(0, Math.trunc(quantity));
  if (qty === 0) return 0;
  const baseUnit =
    pricingUnit === "PER_100G"
      ? calculateWeightedUnitPriceIDR(unitPriceIDR, weightGrams)
      : Math.max(0, Math.trunc(unitPriceIDR));
  const mods = Math.max(0, Math.trunc(modifierTotalIDR));
  return (baseUnit + mods) * qty;
}

/**
 * Formats integer grams into an Indonesian culinary label, e.g. 650 -> "650g (6,5 ons)".
 */
export function formatWeightLabel(grams: number): string {
  const g = Math.max(0, Math.trunc(grams));
  if (g === 0) return "0g";
  const onsWhole = Math.floor(g / 100);
  const onsTenths = Math.floor((g % 100) / 10);
  const onsText = onsTenths > 0 ? `${onsWhole},${onsTenths} ons` : `${onsWhole} ons`;
  return `${g.toLocaleString("id-ID")}g (${onsText})`;
}

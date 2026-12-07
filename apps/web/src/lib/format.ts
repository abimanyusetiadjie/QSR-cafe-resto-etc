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
  serviceChargeBPS: number;
  taxPB1BPS: number;
  taxInclusive: boolean;
  roundingUnit: number;
}

export interface EstimatedTotals {
  subtotalIDR: number;
  serviceChargeIDR: number;
  taxPB1IDR: number;
  roundingIDR: number;
  grandTotalIDR: number;
}

export function calculateEstimatedTotals(input: EstimatedTotalsInput): EstimatedTotals {
  const subtotal = Math.max(0, Math.trunc(input.subtotalIDR));
  let serviceChargeIDR = 0;
  let taxPB1IDR = 0;
  let preRound = subtotal;

  if (input.taxInclusive) {
    taxPB1IDR = extractInclusiveBPS(subtotal, input.taxPB1BPS);
    const beforeTax = subtotal - taxPB1IDR;
    serviceChargeIDR = extractInclusiveBPS(beforeTax, input.serviceChargeBPS);
    preRound = subtotal;
  } else {
    serviceChargeIDR = applyBPS(subtotal, input.serviceChargeBPS);
    taxPB1IDR = applyBPS(subtotal + serviceChargeIDR, input.taxPB1BPS);
    preRound = subtotal + serviceChargeIDR + taxPB1IDR;
  }

  const { rounded, delta } = roundToUnit(preRound, input.roundingUnit);
  return {
    subtotalIDR: subtotal,
    serviceChargeIDR,
    taxPB1IDR,
    roundingIDR: delta,
    grandTotalIDR: rounded,
  };
}

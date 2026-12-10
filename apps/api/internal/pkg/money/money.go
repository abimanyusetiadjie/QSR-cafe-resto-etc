package money

// BPSDenominator is 100.00% expressed in basis points.
const BPSDenominator int64 = 10000

// ApplyBPS computes round-half-up percentage of amount using integer basis points only.
// Example: ApplyBPS(25000, 1000) == 2500 (10.00%).
func ApplyBPS(amount int64, bps int32) int64 {
	if amount <= 0 || bps <= 0 {
		return 0
	}
	b := int64(bps)
	quot := amount / BPSDenominator
	rem := amount % BPSDenominator
	return quot*b + (rem*b+BPSDenominator/2)/BPSDenominator
}

// ExtractInclusiveBPS extracts the tax/charge component already embedded in an inclusive price.
// Formula: amount * bps / (10000 + bps) with round-half-up integer arithmetic.
func ExtractInclusiveBPS(amount int64, bps int32) int64 {
	if amount <= 0 || bps <= 0 {
		return 0
	}
	b := int64(bps)
	denom := BPSDenominator + b
	quot := amount / denom
	rem := amount % denom
	return quot*b + (rem*b+denom/2)/denom
}

// RoundToUnit rounds amount to the nearest multiple of unit using half-up integer arithmetic.
// Returns (roundedAmount, roundingDelta). If unit <= 1, returns (amount, 0).
func RoundToUnit(amount int64, unit int64) (int64, int64) {
	if unit <= 1 || amount <= 0 {
		return amount, 0
	}
	rem := amount % unit
	if rem == 0 {
		return amount, 0
	}
	var rounded int64
	if rem*2 >= unit {
		rounded = amount + (unit - rem)
	} else {
		rounded = amount - rem
	}
	return rounded, rounded - amount
}

// OrderCalcInput defines integer inputs for computing IDR order totals.
type OrderCalcInput struct {
	SubtotalIDR      int64
	DiscountIDR      int64
	ServiceChargeBPS int32
	TaxPB1BPS        int32
	TaxInclusive     bool
	RoundingUnit     int64
}

// OrderTotals holds the full breakdown of an order in integer IDR.
type OrderTotals struct {
	SubtotalIDR      int64
	DiscountIDR      int64
	ServiceChargeIDR int64
	TaxPB1IDR        int64
	RoundingIDR      int64
	GrandTotalIDR    int64
}

// CalculateOrderTotals computes service charge, PB1 tax, rounding, and grand total strictly in int64.
// Standard Indonesian F&B tax cascade (when TaxInclusive == false):
//   net = max(0, subtotal - discount)
//   serviceCharge = ApplyBPS(net, serviceChargeBPS)
//   taxPB1 = ApplyBPS(net + serviceCharge, taxPB1BPS)
//   preRound = net + serviceCharge + taxPB1
// When TaxInclusive == true:
//   net already includes service charge & tax; we extract their integer components for reporting
//   and keep preRound = net.
func CalculateOrderTotals(in OrderCalcInput) OrderTotals {
	subtotal := in.SubtotalIDR
	if subtotal < 0 {
		subtotal = 0
	}
	discount := in.DiscountIDR
	if discount < 0 {
		discount = 0
	}
	if discount > subtotal {
		discount = subtotal
	}
	net := subtotal - discount

	var serviceCharge, taxPB1, preRound int64
	if in.TaxInclusive {
		// Extract PB1 first from total net, then service charge from ex-PB1 base.
		taxPB1 = ExtractInclusiveBPS(net, in.TaxPB1BPS)
		beforeTax := net - taxPB1
		serviceCharge = ExtractInclusiveBPS(beforeTax, in.ServiceChargeBPS)
		preRound = net
	} else {
		serviceCharge = ApplyBPS(net, in.ServiceChargeBPS)
		taxPB1 = ApplyBPS(net+serviceCharge, in.TaxPB1BPS)
		preRound = net + serviceCharge + taxPB1
	}

	grandTotal, roundingDelta := RoundToUnit(preRound, in.RoundingUnit)

	return OrderTotals{
		SubtotalIDR:      subtotal,
		DiscountIDR:      discount,
		ServiceChargeIDR: serviceCharge,
		TaxPB1IDR:        taxPB1,
		RoundingIDR:      roundingDelta,
		GrandTotalIDR:    grandTotal,
	}
}

// CalculateCommission computes foodcourt platform/operator commission and vendor net payout.
// Guarantees invariant: grossIDR == commissionIDR + netVendorIDR.
func CalculateCommission(grossIDR int64, commissionBPS int32) (commissionIDR int64, netVendorIDR int64) {
	if grossIDR <= 0 {
		return 0, 0
	}
	if commissionBPS <= 0 {
		return 0, grossIDR
	}
	if commissionBPS >= int32(BPSDenominator) {
		return grossIDR, 0
	}
	commissionIDR = ApplyBPS(grossIDR, commissionBPS)
	if commissionIDR > grossIDR {
		commissionIDR = grossIDR
	}
	netVendorIDR = grossIDR - commissionIDR
	return commissionIDR, netVendorIDR
}

// CalculateWeightedUnitPriceIDR computes the integer IDR price for a PER_100G menu item
// (e.g., live fish / seafood weighed in grams) using exact round-half-up arithmetic (0 floats).
// Formula: (pricePer100gIDR * weightGrams + 50) / 100.
func CalculateWeightedUnitPriceIDR(pricePer100gIDR int64, weightGrams int32) int64 {
	if pricePer100gIDR <= 0 || weightGrams <= 0 {
		return 0
	}
	grams := int64(weightGrams)
	quot := pricePer100gIDR / 100
	rem := pricePer100gIDR % 100
	return quot*grams + (rem*grams+50)/100
}

// CalculateItemLineTotalIDR computes the exact integer line total for either PORTION or PER_100G items.
// For PER_100G items, unitPriceIDR represents the price per 100 grams (1 ons), modifierTotalIDR is added
// per piece/ekor, and the sum is multiplied by quantity.
func CalculateItemLineTotalIDR(
	pricingUnit string,
	unitPriceIDR int64,
	modifierTotalIDR int64,
	quantity int32,
	weightGrams int32,
) int64 {
	if quantity <= 0 {
		return 0
	}
	baseUnit := unitPriceIDR
	if pricingUnit == "PER_100G" {
		baseUnit = CalculateWeightedUnitPriceIDR(unitPriceIDR, weightGrams)
	}
	if baseUnit < 0 {
		baseUnit = 0
	}
	if modifierTotalIDR < 0 {
		modifierTotalIDR = 0
	}
	return (baseUnit + modifierTotalIDR) * int64(quantity)
}

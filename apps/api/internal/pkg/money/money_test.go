package money

import "testing"

func TestApplyBPS(t *testing.T) {
	cases := []struct {
		name   string
		amount int64
		bps    int32
		want   int64
	}{
		{"10% of 25000", 25000, 1000, 2500},
		{"5% of 14500", 14500, 500, 725},
		{"15% of 33333 half-up", 33333, 1500, 5000}, // 4999.95 -> 5000
		{"0% returns 0", 50000, 0, 0},
		{"negative amount returns 0", -1000, 1000, 0},
		{"large amount overflow safe", 9_000_000_000_000, 1000, 900_000_000_000},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := ApplyBPS(tc.amount, tc.bps)
			if got != tc.want {
				t.Fatalf("ApplyBPS(%d, %d) = %d, want %d", tc.amount, tc.bps, got, tc.want)
			}
		})
	}
}

func TestRoundToUnit(t *testing.T) {
	cases := []struct {
		amount    int64
		unit      int64
		wantTotal int64
		wantDelta int64
	}{
		{16748, 100, 16700, -48},
		{16750, 100, 16800, 50},
		{16799, 100, 16800, 1},
		{16700, 100, 16700, 0},
		{16748, 0, 16748, 0},
		{16250, 500, 16500, 250},
	}

	for _, tc := range cases {
		got, delta := RoundToUnit(tc.amount, tc.unit)
		if got != tc.wantTotal || delta != tc.wantDelta {
			t.Fatalf("RoundToUnit(%d, %d) = (%d, %d), want (%d, %d)",
				tc.amount, tc.unit, got, delta, tc.wantTotal, tc.wantDelta)
		}
	}
}

func TestCalculateOrderTotals_Exclusive(t *testing.T) {
	// Subtotal 20,000 | Service 5% = 1,000 | PB1 10% on 21,000 = 2,100 | Total = 23,100
	got := CalculateOrderTotals(OrderCalcInput{
		SubtotalIDR:      20000,
		DiscountIDR:      0,
		ServiceChargeBPS: 500,
		TaxPB1BPS:        1000,
		TaxInclusive:     false,
		RoundingUnit:     100,
	})

	if got.ServiceChargeIDR != 1000 {
		t.Fatalf("ServiceChargeIDR = %d, want 1000", got.ServiceChargeIDR)
	}
	if got.TaxPB1IDR != 2100 {
		t.Fatalf("TaxPB1IDR = %d, want 2100", got.TaxPB1IDR)
	}
	if got.RoundingIDR != 0 {
		t.Fatalf("RoundingIDR = %d, want 0", got.RoundingIDR)
	}
	if got.GrandTotalIDR != 23100 {
		t.Fatalf("GrandTotalIDR = %d, want 23100", got.GrandTotalIDR)
	}
}

func TestCalculateOrderTotals_Inclusive(t *testing.T) {
	// Inclusive total 23,100 should keep grand total 23,100 and extract PB1 & service charge cleanly.
	got := CalculateOrderTotals(OrderCalcInput{
		SubtotalIDR:      23100,
		DiscountIDR:      0,
		ServiceChargeBPS: 500,
		TaxPB1BPS:        1000,
		TaxInclusive:     true,
		RoundingUnit:     100,
	})

	if got.GrandTotalIDR != 23100 {
		t.Fatalf("GrandTotalIDR = %d, want 23100", got.GrandTotalIDR)
	}
	if got.TaxPB1IDR != 2100 {
		t.Fatalf("TaxPB1IDR = %d, want 2100", got.TaxPB1IDR)
	}
	if got.ServiceChargeIDR != 1000 {
		t.Fatalf("ServiceChargeIDR = %d, want 1000", got.ServiceChargeIDR)
	}
}

func TestCalculateCommission_Invariant(t *testing.T) {
	for _, gross := range []int64{1, 999, 14500, 33333, 125750, 9999999} {
		comm, net := CalculateCommission(gross, 1500)
		if comm+net != gross {
			t.Fatalf("invariant violated for gross=%d: comm(%d) + net(%d) != gross", gross, comm, net)
		}
		if comm < 0 || net < 0 {
			t.Fatalf("negative component for gross=%d: comm=%d net=%d", gross, comm, net)
		}
	}
}

func TestCalculateWeightedUnitPriceIDR(t *testing.T) {
	cases := []struct {
		name      string
		per100g   int64
		grams     int32
		wantIDR   int64
	}{
		{"Gurame 18k/100g x 600g", 18000, 600, 108000},
		{"Gurame 18k/100g x 725g", 18000, 725, 130500},
		{"Half-up rounding 18555/100g x 10g", 18555, 10, 1856}, // 1855.5 -> 1856
		{"Udang 28k/100g x 350g", 28000, 350, 98000},
		{"Zero grams", 18000, 0, 0},
		{"Zero price", 0, 600, 0},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got := CalculateWeightedUnitPriceIDR(tc.per100g, tc.grams)
			if got != tc.wantIDR {
				t.Fatalf("CalculateWeightedUnitPriceIDR(%d, %d) = %d, want %d", tc.per100g, tc.grams, got, tc.wantIDR)
			}
		})
	}
}

func TestCalculateItemLineTotalIDR(t *testing.T) {
	// Weighted: 18,000/100g * 700g = 126,000 + 5,000 modifier = 131,000 * 2 = 262,000
	gotWeighted := CalculateItemLineTotalIDR("PER_100G", 18000, 5000, 2, 700)
	if gotWeighted != 262000 {
		t.Fatalf("weighted line total = %d, want 262000", gotWeighted)
	}

	// Portion: (45,000 + 3,000) * 3 = 144,000
	gotPortion := CalculateItemLineTotalIDR("PORTION", 45000, 3000, 3, 0)
	if gotPortion != 144000 {
		t.Fatalf("portion line total = %d, want 144000", gotPortion)
	}
}

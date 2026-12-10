package escpos

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestWordWrapAndPaperWidths(t *testing.T) {
	if ColumnsForPaperWidth(58) != 32 {
		t.Fatalf("expected 58mm -> 32 cols")
	}
	if ColumnsForPaperWidth(80) != 48 {
		t.Fatalf("expected 80mm -> 48 cols")
	}

	wrapped := WordWrap("Mie Hompimpa Gurih Pedas Nampol Level 6 Ekstra Pangsit", 32)
	if len(wrapped) < 2 {
		t.Fatalf("expected wrapped lines >= 2, got %v", wrapped)
	}
	for _, line := range wrapped {
		if len(line) > 32 {
			t.Fatalf("line exceeded 32 chars (%d): %q", len(line), line)
		}
	}
}

func TestFormatIDR(t *testing.T) {
	cases := map[int64]string{
		0:       "Rp0",
		500:     "Rp500",
		14500:   "Rp14.500",
		1250000: "Rp1.250.000",
		-100:    "-Rp100",
	}
	for in, want := range cases {
		if got := FormatIDR(in); got != want {
			t.Fatalf("FormatIDR(%d) = %q, want %q", in, got, want)
		}
	}
}

func TestFormatDocument_Receipt58And80mm(t *testing.T) {
	doc := Document{
		OutletName:       "Kedai Mie Nusantara — Kemang",
		OutletAddress:    "Jl. Kemang Raya No. 88, Jakarta Selatan",
		OrderNumber:      "ORD-20261206-0001-ABCD",
		QueueNumber:      1,
		TableLabel:       "Meja M-01",
		CustomerName:     "Raka",
		Items: []LineItem{
			{
				Name:      "Mie Hompimpa Gurih",
				Quantity:  2,
				LineTotal: 34000,
				Modifiers: []string{"Level 3 (Pedas Nampol)", "Ekstra Pangsit Goreng (2 pcs)"},
				Notes:     "Tanpa daun bawang, saus dipisah",
			},
		},
		SubtotalIDR:      34000,
		ServiceChargeIDR: 1700,
		TaxPB1IDR:        3570,
		RoundingIDR:      30,
		GrandTotalIDR:    39300,
		PaymentMethod:    "QRIS",
		FooterText:       "Terima kasih telah berkunjung!",
		CreatedAt:        time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC),
	}

	for _, width := range []int16{58, 80} {
		cols := ColumnsForPaperWidth(width)
		raw, preview := FormatDocument("RECEIPT", width, doc)

		if !bytes.HasPrefix(raw, CmdInit) {
			t.Fatalf("width %dmm: missing ESC @ init sequence", width)
		}
		if !bytes.HasSuffix(raw, CmdFeedAndCut) {
			t.Fatalf("width %dmm: missing GS V auto-cut sequence", width)
		}
		for _, line := range strings.Split(strings.TrimRight(preview, "\n"), "\n") {
			if len(line) > cols {
				t.Fatalf("width %dmm (%d cols): line overflowed (%d chars): %q", width, cols, len(line), line)
			}
		}
		if !strings.Contains(preview, "Rp39.300") {
			t.Fatalf("width %dmm: missing formatted grand total in preview:\n%s", width, preview)
		}
	}
}

func TestFormatDocument_KitchenTicketHighlightsModifiers(t *testing.T) {
	doc := Document{
		OutletName:  "Kedai Mie Nusantara",
		StationName: "Dapur Utama (Mie)",
		OrderNumber: "ORD-20261206-0002-BEEF",
		QueueNumber: 2,
		TableLabel:  "Meja M-04",
		Items: []LineItem{
			{
				Name:      "Mie Gaco Manis Pedas",
				Quantity:  1,
				Modifiers: []string{"Level 6 (Ekstra Pedas)"},
				Notes:     "Alergi kacang",
			},
		},
		CreatedAt: time.Now(),
	}

	raw, preview := FormatDocument("KITCHEN_TICKET", 58, doc)
	if !bytes.HasPrefix(raw, CmdInit) || !bytes.HasSuffix(raw, CmdFeedAndCut) {
		t.Fatalf("kitchen ticket missing ESC/POS init or auto-cut")
	}
	if !strings.Contains(preview, "LEVEL 6 (EKSTRA PEDAS)") {
		t.Fatalf("expected uppercase modifier highlight in kitchen ticket:\n%s", preview)
	}
	if !strings.Contains(preview, "[CATATAN] Alergi kacang") {
		t.Fatalf("expected highlighted note in kitchen ticket:\n%s", preview)
	}
}

func TestFormatDocument_CupStickerTSPL_40And50mm(t *testing.T) {
	doc := Document{
		OutletName:   "Kopi Senja Roastery",
		OrderNumber:  "ORD-20261209-0014-CAFE",
		QueueNumber:  14,
		CustomerName: "Nadia",
		Items: []LineItem{
			{
				Name:      "Es Kopi Susu Gula Aren",
				Quantity:  2,
				Modifiers: []string{"Oat Milk", "Less Ice", "50% Sugar"},
				Notes:     "Dipisah es",
			},
		},
		CreatedAt: time.Date(2026, 12, 9, 8, 15, 0, 0, time.UTC),
	}

	for _, width := range []int16{40, 50} {
		raw, preview := FormatDocument("CUP_STICKER", width, doc)
		rawStr := string(raw)

		wantSize := "SIZE 50 mm, 30 mm"
		if width == 40 {
			wantSize = "SIZE 40 mm, 30 mm"
		}
		if !strings.Contains(rawStr, wantSize) {
			t.Fatalf("width %dmm: missing TSPL %q in:\n%s", width, wantSize, rawStr)
		}
		if strings.Count(rawStr, "PRINT 1,1") != 2 {
			t.Fatalf("width %dmm: expected 2 individual cup labels (qty=2), got %d", width, strings.Count(rawStr, "PRINT 1,1"))
		}
		if !strings.Contains(rawStr, "#014 (1/2) Nadia") || !strings.Contains(rawStr, "#014 (2/2) Nadia") {
			t.Fatalf("width %dmm: missing cup counter headers in TSPL:\n%s", width, rawStr)
		}
		if !strings.Contains(preview, "Oat Milk") {
			t.Fatalf("width %dmm: missing modifier in preview:\n%s", width, preview)
		}
	}
}

func TestFormatDocument_ProformaBill_And_CheckerSlip(t *testing.T) {
	doc := Document{
		OutletName:       "Saung Nusantara — Resto Keluarga",
		OutletAddress:    "Jl. Raya Bogor KM 28, Cibubur",
		OrderNumber:      "ORD-20261210-0005-SNG1",
		QueueNumber:      5,
		TableLabel:       "Saung S-02",
		CustomerName:     "Keluarga Pak Budi",
		BatchNo:          2,
		PrintCount:       2,
		TaxLabel:         "PBJT 10%",
		Items: []LineItem{
			{
				Name:      "Gurame Bakar Kecap Madu",
				Quantity:  2,
				LineTotal: 196000,
				Modifiers: []string{"Sambal Cobek", "Bakar Sedang"},
				Notes:     "Antar duluan",
			},
			{
				Name:      "Nasi Liwet Kastrol (4 Pax)",
				Quantity:  1,
				LineTotal: 65000,
			},
		},
		SubtotalIDR:      261000,
		ServiceChargeIDR: 13050,
		TaxPB1IDR:        27405,
		RoundingIDR:      45,
		GrandTotalIDR:    301500,
		DownPaymentIDR:   100000,
		RemainingDueIDR:  201500,
		CreatedAt:        time.Date(2026, 12, 10, 12, 30, 0, 0, time.UTC),
	}

	for _, width := range []int16{58, 80} {
		cols := ColumnsForPaperWidth(width)

		rawPre, prevPre := FormatDocument("PROFORMA_BILL", width, doc)
		if !bytes.HasPrefix(rawPre, CmdInit) || !bytes.HasSuffix(rawPre, CmdFeedAndCut) {
			t.Fatalf("proforma %dmm missing init/cut", width)
		}
		for _, line := range strings.Split(strings.TrimRight(prevPre, "\n"), "\n") {
			if len(line) > cols {
				t.Fatalf("proforma %dmm (%d cols) overflow (%d): %q", width, cols, len(line), line)
			}
		}
		for _, must := range []string{"NOTA SEMENTARA", "BUKAN BUKTI PEMBAYARAN", "CETAK KE-2", "PBJT 10%", "DP Reservasi", "Rp201.500"} {
			if !strings.Contains(prevPre, must) {
				t.Fatalf("proforma %dmm missing %q in:\n%s", width, must, prevPre)
			}
		}

		rawChk, prevChk := FormatDocument("CHECKER_SLIP", width, doc)
		if !bytes.HasPrefix(rawChk, CmdInit) || !bytes.HasSuffix(rawChk, CmdFeedAndCut) {
			t.Fatalf("checker %dmm missing init/cut", width)
		}
		for _, line := range strings.Split(strings.TrimRight(prevChk, "\n"), "\n") {
			if len(line) > cols {
				t.Fatalf("checker %dmm (%d cols) overflow (%d): %q", width, cols, len(line), line)
			}
		}
		for _, must := range []string{"CHECKER SLIP RUNNER", "GELOMBANG #2", "[ ] 2x Gurame Bakar", "[ ] 1x Nasi Liwet"} {
			if !strings.Contains(prevChk, must) {
				t.Fatalf("checker %dmm missing %q in:\n%s", width, must, prevChk)
			}
		}
	}
}

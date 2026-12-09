package escpos

import (
	"bytes"
	"fmt"
	"strings"
	"time"
)

// Standard ESC/POS command sequences.
var (
	CmdInit         = []byte{0x1B, 0x40}       // ESC @ : Initialize printer
	CmdAlignLeft    = []byte{0x1B, 0x61, 0x00} // ESC a 0
	CmdAlignCenter  = []byte{0x1B, 0x61, 0x01} // ESC a 1
	CmdAlignRight   = []byte{0x1B, 0x61, 0x02} // ESC a 2
	CmdBoldOn       = []byte{0x1B, 0x45, 0x01} // ESC E 1
	CmdBoldOff      = []byte{0x1B, 0x45, 0x00} // ESC E 0
	CmdNormalSize   = []byte{0x1D, 0x21, 0x00} // GS ! 0x00
	CmdDoubleHeight = []byte{0x1D, 0x21, 0x01} // GS ! 0x01
	CmdDoubleBoth   = []byte{0x1D, 0x21, 0x11} // GS ! 0x11 (2x width & 2x height)
	CmdFeedAndCut   = []byte{0x1D, 0x56, 0x42, 0x03} // GS V B 3 : Feed 3 lines & partial auto-cut
)

// LineItem matches apps/api printing.PrintLineItem.
type LineItem struct {
	Name      string   `json:"name"`
	Quantity  int32    `json:"quantity"`
	LineTotal int64    `json:"line_total_idr,omitempty"`
	Modifiers []string `json:"modifiers,omitempty"`
	Notes     string   `json:"notes,omitempty"`
}

// Document matches apps/api printing.PrintDocumentPayload.
type Document struct {
	OutletName       string     `json:"outlet_name"`
	OutletAddress    string     `json:"outlet_address,omitempty"`
	StationName      string     `json:"station_name,omitempty"`
	OrderNumber      string     `json:"order_number"`
	QueueNumber      int32      `json:"queue_number"`
	TableLabel       string     `json:"table_label,omitempty"`
	CustomerName     string     `json:"customer_name,omitempty"`
	OrderChannel     string     `json:"order_channel,omitempty"`
	Items            []LineItem `json:"items"`
	SubtotalIDR      int64      `json:"subtotal_idr,omitempty"`
	DiscountIDR      int64      `json:"discount_idr,omitempty"`
	ServiceChargeIDR int64      `json:"service_charge_idr,omitempty"`
	TaxPB1IDR        int64      `json:"tax_pb1_idr,omitempty"`
	RoundingIDR      int64      `json:"rounding_idr,omitempty"`
	GrandTotalIDR    int64      `json:"grand_total_idr,omitempty"`
	PaymentMethod    string     `json:"payment_method,omitempty"`
	FooterText       string     `json:"footer_text,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
}

// ColumnsForPaperWidth returns exact character columns mandated by docs/Rules.md:
// 58mm -> 32 chars/line, 80mm -> 48 chars/line.
func ColumnsForPaperWidth(paperWidthMM int16) int {
	if paperWidthMM == 58 {
		return 32
	}
	return 48
}

// WordWrap splits text cleanly along word boundaries so no line exceeds maxCols.
func WordWrap(text string, maxCols int) []string {
	if maxCols <= 0 {
		return nil
	}
	clean := strings.TrimSpace(text)
	if clean == "" {
		return nil
	}

	words := strings.Fields(clean)
	lines := make([]string, 0, len(words))
	var current string

	for _, w := range words {
		// Hard-break single words longer than maxCols.
		for len(w) > maxCols {
			if current != "" {
				lines = append(lines, current)
				current = ""
			}
			lines = append(lines, w[:maxCols])
			w = w[maxCols:]
		}

		if current == "" {
			current = w
		} else if len(current)+1+len(w) <= maxCols {
			current += " " + w
		} else {
			lines = append(lines, current)
			current = w
		}
	}
	if current != "" {
		lines = append(lines, current)
	}
	return lines
}

// FormatTwoColumns aligns left and right strings onto a single line of width cols.
func FormatTwoColumns(left, right string, cols int) string {
	if len(left)+1+len(right) <= cols {
		spaces := cols - len(left) - len(right)
		return left + strings.Repeat(" ", spaces) + right
	}
	maxLeft := cols - len(right) - 1
	if maxLeft < 1 {
		if len(right) > cols {
			return right[:cols]
		}
		return right
	}
	return left[:maxLeft] + " " + right
}

// FormatIDR formats integer Rupiah without decimals (e.g., 37000 -> "Rp37.000").
func FormatIDR(amount int64) string {
	neg := amount < 0
	if neg {
		amount = -amount
	}
	raw := fmt.Sprintf("%d", amount)
	var b strings.Builder
	rem := len(raw) % 3
	if rem > 0 {
		b.WriteString(raw[:rem])
		if len(raw) > rem {
			b.WriteByte('.')
		}
	}
	for i := rem; i < len(raw); i += 3 {
		if i > rem {
			b.WriteByte('.')
		}
		b.WriteString(raw[i : i+3])
	}
	if neg {
		return "-Rp" + b.String()
	}
	return "Rp" + b.String()
}

// FormatDocument builds raw ESC/POS bytes (or TSPL bytes for CUP_STICKER) and a clean plain-text preview.
func FormatDocument(jobType string, paperWidthMM int16, doc Document) ([]byte, string) {
	if jobType == "CUP_STICKER" {
		return FormatCupStickerTSPL(paperWidthMM, doc)
	}
	cols := ColumnsForPaperWidth(paperWidthMM)
	sep := strings.Repeat("-", cols)
	doubleSep := strings.Repeat("=", cols)

	var esc bytes.Buffer
	var preview strings.Builder

	writeLine := func(line string) {
		esc.WriteString(line)
		esc.WriteByte('\n')
		preview.WriteString(line)
		preview.WriteByte('\n')
	}
	writeWrapped := func(prefix, text string) {
		wrapWidth := cols - len(prefix)
		if wrapWidth < 8 {
			wrapWidth = cols
			prefix = ""
		}
		for idx, l := range WordWrap(text, wrapWidth) {
			if idx == 0 {
				writeLine(prefix + l)
			} else {
				writeLine(strings.Repeat(" ", len(prefix)) + l)
			}
		}
	}

	esc.Write(CmdInit)
	esc.Write(CmdAlignCenter)
	esc.Write(CmdBoldOn)
	if jobType == "KITCHEN_TICKET" {
		esc.Write(CmdDoubleHeight)
		header := "TIKET DAPUR"
		if doc.StationName != "" {
			header = strings.ToUpper(doc.StationName)
		}
		for _, l := range WordWrap(header, cols) {
			writeLine(l)
		}
		esc.Write(CmdNormalSize)
	} else {
		for _, l := range WordWrap(strings.ToUpper(doc.OutletName), cols) {
			writeLine(l)
		}
	}
	esc.Write(CmdBoldOff)

	if jobType != "KITCHEN_TICKET" && doc.OutletAddress != "" {
		for _, l := range WordWrap(doc.OutletAddress, cols) {
			writeLine(l)
		}
	}

	if doc.QueueNumber > 0 {
		esc.Write(CmdBoldOn)
		esc.Write(CmdDoubleBoth)
		writeLine(fmt.Sprintf("NO #%03d", doc.QueueNumber))
		esc.Write(CmdNormalSize)
		esc.Write(CmdBoldOff)
	}

	esc.Write(CmdAlignLeft)
	writeLine(doubleSep)

	ts := doc.CreatedAt
	if ts.IsZero() {
		ts = time.Now()
	}
	writeLine(FormatTwoColumns("Order:", doc.OrderNumber, cols))
	writeLine(FormatTwoColumns("Waktu:", ts.Local().Format("02/01/2006 15:04"), cols))
	if doc.TableLabel != "" {
		esc.Write(CmdBoldOn)
		writeLine(FormatTwoColumns("Meja:", doc.TableLabel, cols))
		esc.Write(CmdBoldOff)
	}
	if doc.CustomerName != "" {
		writeLine(FormatTwoColumns("Pelanggan:", doc.CustomerName, cols))
	}

	writeLine(sep)

	if jobType == "TEST_PRINT" {
		esc.Write(CmdAlignCenter)
		esc.Write(CmdBoldOn)
		writeLine("TEST PRINT BERHASIL")
		esc.Write(CmdBoldOff)
		writeWrapped("", fmt.Sprintf("Lebar kertas: %dmm (%d kolom)", paperWidthMM, cols))
		if doc.FooterText != "" {
			writeWrapped("", doc.FooterText)
		}
		esc.Write(CmdAlignLeft)
		writeLine(doubleSep)
		esc.Write(CmdFeedAndCut)
		return esc.Bytes(), preview.String()
	}

	// Items
	for _, it := range doc.Items {
		qtyLabel := fmt.Sprintf("%dx %s", it.Quantity, it.Name)
		if jobType == "KITCHEN_TICKET" {
			esc.Write(CmdBoldOn)
			esc.Write(CmdDoubleHeight)
			writeWrapped("", qtyLabel)
			esc.Write(CmdNormalSize)
			esc.Write(CmdBoldOff)
		} else {
			priceStr := FormatIDR(it.LineTotal)
			if len(qtyLabel)+1+len(priceStr) <= cols {
				writeLine(FormatTwoColumns(qtyLabel, priceStr, cols))
			} else {
				writeWrapped("", qtyLabel)
				writeLine(FormatTwoColumns("", priceStr, cols))
			}
		}

		for _, mod := range it.Modifiers {
			if jobType == "KITCHEN_TICKET" {
				esc.Write(CmdBoldOn)
				writeWrapped("  >> ", strings.ToUpper(mod))
				esc.Write(CmdBoldOff)
			} else {
				writeWrapped("  + ", mod)
			}
		}

		if strings.TrimSpace(it.Notes) != "" {
			esc.Write(CmdBoldOn)
			writeWrapped("  [CATATAN] ", it.Notes)
			esc.Write(CmdBoldOff)
		}
	}

	if jobType != "KITCHEN_TICKET" {
		writeLine(sep)
		writeLine(FormatTwoColumns("Subtotal", FormatIDR(doc.SubtotalIDR), cols))
		if doc.DiscountIDR > 0 {
			writeLine(FormatTwoColumns("Diskon", "-"+FormatIDR(doc.DiscountIDR), cols))
		}
		if doc.ServiceChargeIDR > 0 {
			writeLine(FormatTwoColumns("Service", FormatIDR(doc.ServiceChargeIDR), cols))
		}
		if doc.TaxPB1IDR > 0 {
			writeLine(FormatTwoColumns("PB1", FormatIDR(doc.TaxPB1IDR), cols))
		}
		if doc.RoundingIDR != 0 {
			writeLine(FormatTwoColumns("Pembulatan", FormatIDR(doc.RoundingIDR), cols))
		}
		writeLine(doubleSep)
		esc.Write(CmdBoldOn)
		writeLine(FormatTwoColumns("TOTAL", FormatIDR(doc.GrandTotalIDR), cols))
		if doc.PaymentMethod != "" {
			writeLine(FormatTwoColumns("Bayar ("+doc.PaymentMethod+")", "LUNAS", cols))
		}
		esc.Write(CmdBoldOff)
		writeLine(sep)
		if doc.FooterText != "" {
			esc.Write(CmdAlignCenter)
			for _, l := range WordWrap(doc.FooterText, cols) {
				writeLine(l)
			}
			esc.Write(CmdAlignLeft)
		}
	} else {
		writeLine(doubleSep)
	}

	esc.WriteString("\n\n")
	esc.Write(CmdFeedAndCut)
	return esc.Bytes(), preview.String()
}

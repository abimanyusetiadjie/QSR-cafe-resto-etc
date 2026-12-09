package escpos

import (
	"bytes"
	"fmt"
	"strings"
	"time"
)

func sanitizeTSPLText(s string) string {
	cleaned := strings.ReplaceAll(strings.TrimSpace(s), "\"", "'")
	cleaned = strings.ReplaceAll(cleaned, "\r", " ")
	cleaned = strings.ReplaceAll(cleaned, "\n", " ")
	return cleaned
}

// FormatCupStickerTSPL builds raw TSPL (TSC Printer Language) commands for 40x30mm or 50x30mm
// die-cut thermal cup stickers (203 DPI = 8 dots/mm). Each item unit expands to its own peel-and-stick label.
func FormatCupStickerTSPL(paperWidthMM int16, doc Document) ([]byte, string) {
	widthMM := int(paperWidthMM)
	if widthMM != 40 && widthMM != 50 {
		widthMM = 50
	}
	const heightMM = 30
	// At 203 DPI (~8 dots/mm): 50mm = 400 dots (bar 376), 40mm = 320 dots (bar 296).
	barWidthDots := widthMM*8 - 24
	maxCharsTitle := 22
	maxCharsBody := 28
	if widthMM == 40 {
		maxCharsTitle = 17
		maxCharsBody = 22
	}

	ts := doc.CreatedAt
	if ts.IsZero() {
		ts = time.Now()
	}
	timeStr := ts.Local().Format("15:04")

	// Expand line items into individual cup stickers so quantity=2 prints "1/2" and "2/2".
	type cupEntry struct {
		Name      string
		Modifiers []string
		Notes     string
	}
	cups := make([]cupEntry, 0, len(doc.Items))
	for _, it := range doc.Items {
		qty := int(it.Quantity)
		if qty < 1 {
			qty = 1
		}
		for i := 0; i < qty; i++ {
			cups = append(cups, cupEntry{
				Name:      it.Name,
				Modifiers: it.Modifiers,
				Notes:     it.Notes,
			})
		}
	}
	if len(cups) == 0 {
		cups = append(cups, cupEntry{
			Name:      "TEST CUP STICKER",
			Modifiers: []string{"TSPL OK"},
		})
	}

	totalCups := len(cups)
	var tspl bytes.Buffer
	var preview strings.Builder

	for idx, cup := range cups {
		cupNum := idx + 1
		guest := sanitizeTSPLText(doc.CustomerName)
		if guest == "" {
			guest = sanitizeTSPLText(doc.TableLabel)
		}
		if guest == "" {
			guest = "Tamu"
		}
		headerText := fmt.Sprintf("#%03d (%d/%d) %s", doc.QueueNumber, cupNum, totalCups, guest)
		if len(headerText) > maxCharsBody {
			headerText = headerText[:maxCharsBody]
		}

		tspl.WriteString(fmt.Sprintf("SIZE %d mm, %d mm\r\n", widthMM, heightMM))
		tspl.WriteString("GAP 2 mm, 0 mm\r\n")
		tspl.WriteString("DIRECTION 1\r\n")
		tspl.WriteString("CLS\r\n")
		tspl.WriteString(fmt.Sprintf("TEXT 12,10,\"2\",0,1,1,\"%s\"\r\n", sanitizeTSPLText(headerText)))
		tspl.WriteString(fmt.Sprintf("BAR 12,34,%d,2\r\n", barWidthDots))

		preview.WriteString(fmt.Sprintf("[CUP %d/%d %dx%dmm] %s\n", cupNum, totalCups, widthMM, heightMM, headerText))

		y := 42
		titleLines := WordWrap(sanitizeTSPLText(cup.Name), maxCharsTitle)
		if len(titleLines) > 2 {
			titleLines = titleLines[:2]
		}
		for _, tl := range titleLines {
			tspl.WriteString(fmt.Sprintf("TEXT 12,%d,\"3\",0,1,1,\"%s\"\r\n", y, sanitizeTSPLText(tl)))
			preview.WriteString("  " + tl + "\n")
			y += 26
		}

		if len(cup.Modifiers) > 0 {
			modJoined := "+ " + strings.Join(cup.Modifiers, " / ")
			modLines := WordWrap(sanitizeTSPLText(modJoined), maxCharsBody)
			if len(modLines) > 3 {
				modLines = modLines[:3]
			}
			for _, ml := range modLines {
				if y > 186 {
					break
				}
				tspl.WriteString(fmt.Sprintf("TEXT 12,%d,\"1\",0,1,1,\"%s\"\r\n", y, sanitizeTSPLText(ml)))
				preview.WriteString("  " + ml + "\n")
				y += 18
			}
		}

		if strings.TrimSpace(cup.Notes) != "" && y <= 186 {
			noteLine := "NOTE: " + sanitizeTSPLText(cup.Notes)
			if len(noteLine) > maxCharsBody {
				noteLine = noteLine[:maxCharsBody]
			}
			tspl.WriteString(fmt.Sprintf("TEXT 12,%d,\"1\",0,1,1,\"%s\"\r\n", y, noteLine))
			preview.WriteString("  " + noteLine + "\n")
		}

		footer := sanitizeTSPLText(fmt.Sprintf("%s | %s", timeStr, doc.OutletName))
		if len(footer) > maxCharsBody {
			footer = footer[:maxCharsBody]
		}
		tspl.WriteString(fmt.Sprintf("TEXT 12,212,\"1\",0,1,1,\"%s\"\r\n", footer))
		tspl.WriteString("PRINT 1,1\r\n")
		preview.WriteString("  " + footer + "\n---\n")
	}

	return tspl.Bytes(), preview.String()
}

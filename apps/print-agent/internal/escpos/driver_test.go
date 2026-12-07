package escpos

import (
	"bytes"
	"context"
	"io"
	"net"
	"testing"
	"time"
)

func TestDispatcher_TCPLANRealSocket(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen tcp: %v", err)
	}
	defer func() {
		if closeErr := ln.Close(); closeErr != nil {
			t.Logf("close listener: %v", closeErr)
		}
	}()

	receivedCh := make(chan []byte, 1)
	go func() {
		conn, acceptErr := ln.Accept()
		if acceptErr != nil {
			return
		}
		defer func() {
			if closeErr := conn.Close(); closeErr != nil {
				t.Logf("close accepted conn: %v", closeErr)
			}
		}()
		data, _ := io.ReadAll(conn)
		receivedCh <- data
	}()

	raw, preview := FormatDocument("TEST_PRINT", 80, Document{
		OutletName:  "Mock Thermal Test",
		OrderNumber: "TEST-001",
		FooterText:  "OK",
	})

	dispatcher := NewDispatcher(false, 2*time.Second, nil)
	if err := dispatcher.Send(context.Background(), PrinterTarget{
		Name:             "Mock LAN Printer",
		ConnectionType:   "TCP_LAN",
		ConnectionTarget: ln.Addr().String(),
	}, raw, preview, 1); err != nil {
		t.Fatalf("Dispatcher.Send failed: %v", err)
	}

	select {
	case got := <-receivedCh:
		if !bytes.Equal(got, raw) {
			t.Fatalf("received %d bytes != sent %d bytes", len(got), len(raw))
		}
	case <-time.After(2 * time.Second):
		t.Fatalf("timed out waiting for mock TCP thermal printer to receive ESC/POS bytes")
	}
}

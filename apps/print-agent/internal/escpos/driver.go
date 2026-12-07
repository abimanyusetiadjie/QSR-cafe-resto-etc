package escpos

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"os"
	"strings"
	"sync"
	"time"
)

// PrinterTarget describes a physical ESC/POS printer destination.
type PrinterTarget struct {
	Name             string
	ConnectionType   string // TCP_LAN | USB
	ConnectionTarget string // e.g., 192.168.1.50:9100 or \\.\USB001 or /dev/usb/lp0
}

// Dispatcher sends raw ESC/POS bytes to multiple printers in parallel while serializing
// concurrent writes to the same physical printer target.
type Dispatcher struct {
	dryRun  bool
	timeout time.Duration
	log     *slog.Logger

	mu    sync.Mutex
	locks map[string]*sync.Mutex
}

// NewDispatcher creates a multi-printer ESC/POS Dispatcher.
func NewDispatcher(dryRun bool, timeout time.Duration, log *slog.Logger) *Dispatcher {
	if timeout <= 0 {
		timeout = 5 * time.Second
	}
	return &Dispatcher{
		dryRun:  dryRun,
		timeout: timeout,
		log:     log,
		locks:   make(map[string]*sync.Mutex),
	}
}

func (d *Dispatcher) lockFor(targetKey string) *sync.Mutex {
	d.mu.Lock()
	defer d.mu.Unlock()
	m, ok := d.locks[targetKey]
	if !ok {
		m = &sync.Mutex{}
		d.locks[targetKey] = m
	}
	return m
}

// Send writes raw ESC/POS bytes copies times to the target printer.
func (d *Dispatcher) Send(ctx context.Context, target PrinterTarget, rawBytes []byte, preview string, copies int16) error {
	if copies <= 0 {
		copies = 1
	}

	targetLock := d.lockFor(target.ConnectionType + ":" + target.ConnectionTarget)
	targetLock.Lock()
	defer targetLock.Unlock()

	if d.dryRun {
		if d.log != nil {
			d.log.Info("print_agent_dry_run_output",
				"printer", target.Name,
				"type", target.ConnectionType,
				"target", target.ConnectionTarget,
				"copies", copies,
				"bytes", len(rawBytes),
				"preview", preview,
			)
		}
		return nil
	}

	for copyIdx := int16(0); copyIdx < copies; copyIdx++ {
		switch strings.ToUpper(strings.TrimSpace(target.ConnectionType)) {
		case "TCP_LAN":
			if err := d.sendTCP(ctx, target.ConnectionTarget, rawBytes); err != nil {
				return fmt.Errorf("escpos.Dispatcher.Send(TCP_LAN %s copy %d): %w", target.ConnectionTarget, copyIdx+1, err)
			}
		case "USB":
			if err := sendRawDevice(target.ConnectionTarget, rawBytes); err != nil {
				return fmt.Errorf("escpos.Dispatcher.Send(USB %s copy %d): %w", target.ConnectionTarget, copyIdx+1, err)
			}
		default:
			return fmt.Errorf("escpos.Dispatcher.Send: unsupported connection_type %q", target.ConnectionType)
		}
	}
	return nil
}

func (d *Dispatcher) sendTCP(ctx context.Context, addr string, rawBytes []byte) error {
	targetAddr := strings.TrimSpace(addr)
	if !strings.Contains(targetAddr, ":") {
		targetAddr += ":9100"
	}

	dialer := &net.Dialer{Timeout: d.timeout}
	conn, err := dialer.DialContext(ctx, "tcp", targetAddr)
	if err != nil {
		return fmt.Errorf("dial tcp %s: %w", targetAddr, err)
	}
	defer func() {
		if closeErr := conn.Close(); closeErr != nil && d.log != nil {
			d.log.Warn("escpos.sendTCP: close conn failed", "addr", targetAddr, "err", closeErr)
		}
	}()

	if err := conn.SetWriteDeadline(time.Now().Add(d.timeout)); err != nil {
		return fmt.Errorf("set write deadline: %w", err)
	}

	written := 0
	for written < len(rawBytes) {
		n, writeErr := conn.Write(rawBytes[written:])
		if writeErr != nil {
			return fmt.Errorf("write bytes: %w", writeErr)
		}
		written += n
	}
	return nil
}

func sendRawDevice(devicePath string, rawBytes []byte) error {
	f, err := os.OpenFile(devicePath, os.O_WRONLY, 0)
	if err != nil {
		return fmt.Errorf("open usb device %s: %w", devicePath, err)
	}
	if _, err := f.Write(rawBytes); err != nil {
		if closeErr := f.Close(); closeErr != nil {
			return fmt.Errorf("write usb device %s: %w (close: %v)", devicePath, err, closeErr)
		}
		return fmt.Errorf("write usb device %s: %w", devicePath, err)
	}
	if err := f.Close(); err != nil {
		return fmt.Errorf("close usb device %s: %w", devicePath, err)
	}
	return nil
}

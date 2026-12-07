package analytics

import (
	"log/slog"
	"net/http"
	"strings"
	"time"

	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
)

// Handler exposes HTTP endpoints for Admin sales analytics reports.
type Handler struct {
	svc *Service
	log *slog.Logger
}

// NewHandler creates an analytics Handler.
func NewHandler(svc *Service, log *slog.Logger) *Handler {
	return &Handler{svc: svc, log: log}
}

// SalesReport handles GET /api/v1/outlets/:outlet_id/admin/reports/sales?from=&to=.
func (h *Handler) SalesReport(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}

	now := time.Now().UTC()
	from := now.AddDate(0, 0, -30)
	to := now.Add(24 * time.Hour)

	if rawFrom := strings.TrimSpace(r.URL.Query().Get("from")); rawFrom != "" {
		if parsed, err := parseQueryTime(rawFrom, false); err == nil {
			from = parsed
		}
	}
	if rawTo := strings.TrimSpace(r.URL.Query().Get("to")); rawTo != "" {
		if parsed, err := parseQueryTime(rawTo, true); err == nil {
			to = parsed
		}
	}

	report, err := h.svc.GetSalesReport(r.Context(), outletID, from, to)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, report)
}

// OwnerOutletsSummary handles GET /api/v1/owner/outlets for multi-branch owner switching.
func (h *Handler) OwnerOutletsSummary(w http.ResponseWriter, r *http.Request) {
	claims, ok := middleware.ClaimsFromContext(r.Context())
	if !ok || claims.TenantID == nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Akun tidak terikat tenant.", nil, nil))
		return
	}
	now := time.Now().UTC()
	from := now.AddDate(0, 0, -30)
	to := now.Add(24 * time.Hour)
	res, err := h.svc.GetOwnerOutletsSummary(r.Context(), *claims.TenantID, from, to)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, res)
}

func parseQueryTime(raw string, endOfDay bool) (time.Time, error) {
	if t, err := time.Parse(time.RFC3339, raw); err == nil {
		return t, nil
	}
	d, err := time.Parse("2006-01-02", raw)
	if err != nil {
		return time.Time{}, err
	}
	if endOfDay {
		return d.Add(23*time.Hour + 59*time.Minute + 59*time.Second), nil
	}
	return d, nil
}

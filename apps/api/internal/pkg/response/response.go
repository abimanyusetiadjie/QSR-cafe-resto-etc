package response

import (
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"

	"github.com/go-chi/chi/v5/middleware"
)

// Meta contains envelope metadata returned on every API response.
type Meta struct {
	RequestID  string `json:"request_id,omitempty"`
	SequenceID *int64 `json:"sequence_id,omitempty"`
}

// SuccessEnvelope wraps successful API payloads.
type SuccessEnvelope struct {
	Data any  `json:"data"`
	Meta Meta `json:"meta"`
}

// ErrorBody holds machine-readable error code and human-readable message.
type ErrorBody struct {
	Code    string         `json:"code"`
	Message string         `json:"message"`
	Details map[string]any `json:"details,omitempty"`
}

// ErrorEnvelope wraps API error payloads.
type ErrorEnvelope struct {
	Error ErrorBody `json:"error"`
	Meta  Meta      `json:"meta"`
}

// AppError represents a domain/HTTP error returned by services.
type AppError struct {
	Status  int
	Code    string
	Message string
	Details map[string]any
	Err     error
}

func (e *AppError) Error() string {
	if e.Err != nil {
		return e.Code + ": " + e.Message + " (" + e.Err.Error() + ")"
	}
	return e.Code + ": " + e.Message
}

func (e *AppError) Unwrap() error {
	return e.Err
}

// NewAppError builds an AppError with HTTP status, code, and message.
func NewAppError(status int, code, message string, details map[string]any, err error) *AppError {
	return &AppError{
		Status:  status,
		Code:    code,
		Message: message,
		Details: details,
		Err:     err,
	}
}

// JSON writes a standardized success envelope.
func JSON(w http.ResponseWriter, r *http.Request, status int, data any, seqID ...int64) {
	meta := Meta{RequestID: middleware.GetReqID(r.Context())}
	if len(seqID) > 0 {
		v := seqID[0]
		meta.SequenceID = &v
	}
	writeJSON(w, status, SuccessEnvelope{Data: data, Meta: meta})
}

// RawJSON writes pre-serialized JSON bytes with the given HTTP status (e.g., idempotency replay).
func RawJSON(w http.ResponseWriter, status int, body []byte) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if _, err := w.Write(body); err != nil {
		slog.Default().Error("response.RawJSON: write failed", "err", err)
	}
}

// Error writes a standardized error envelope from an AppError or generic error.
func Error(w http.ResponseWriter, r *http.Request, log *slog.Logger, err error) {
	reqID := middleware.GetReqID(r.Context())
	var appErr *AppError
	if errors.As(err, &appErr) {
		if appErr.Status >= http.StatusInternalServerError && log != nil {
			log.Error("internal app error", "request_id", reqID, "code", appErr.Code, "err", err)
		}
		writeJSON(w, appErr.Status, ErrorEnvelope{
			Error: ErrorBody{
				Code:    appErr.Code,
				Message: appErr.Message,
				Details: appErr.Details,
			},
			Meta: Meta{RequestID: reqID},
		})
		return
	}

	if log != nil {
		log.Error("unhandled error", "request_id", reqID, "err", err)
	}
	writeJSON(w, http.StatusInternalServerError, ErrorEnvelope{
		Error: ErrorBody{
			Code:    "INTERNAL_ERROR",
			Message: "Terjadi kesalahan internal pada server.",
		},
		Meta: Meta{RequestID: reqID},
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	buf, err := json.Marshal(payload)
	if err != nil {
		slog.Default().Error("response.writeJSON: marshal failed", "err", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if _, err := w.Write(buf); err != nil {
		slog.Default().Error("response.writeJSON: write failed", "err", err)
	}
}

package validator

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"unicode"

	govalidator "github.com/go-playground/validator/v10"

	"qsr-o2o/api/internal/pkg/response"
)

const maxRequestBodyBytes = 1 << 20 // 1 MB

var validate = govalidator.New()

// DecodeAndValidate decodes a JSON request body (capped at 1MB) and validates struct tags.
func DecodeAndValidate[T any](r *http.Request) (T, error) {
	var dst T
	limited := io.LimitReader(r.Body, maxRequestBodyBytes)
	dec := json.NewDecoder(limited)
	if err := dec.Decode(&dst); err != nil {
		if errors.Is(err, io.EOF) {
			return dst, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Body JSON tidak boleh kosong.", nil, err)
		}
		return dst, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format JSON tidak valid.", nil, err)
	}
	if err := Struct(dst); err != nil {
		return dst, err
	}
	return dst, nil
}

// Struct validates any struct using go-playground/validator tags and returns an AppError on failure.
func Struct(v any) error {
	if err := validate.Struct(v); err != nil {
		var validationErrs govalidator.ValidationErrors
		if errors.As(err, &validationErrs) {
			fields := make(map[string]any, len(validationErrs))
			for _, fe := range validationErrs {
				fields[fe.Field()] = fmt.Sprintf("failed rule '%s'", fe.Tag())
			}
			return response.NewAppError(
				http.StatusBadRequest,
				"VALIDATION_ERROR",
				"Validasi input gagal.",
				map[string]any{"fields": fields},
				err,
			)
		}
		return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Input tidak valid.", nil, err)
	}
	return nil
}

// NormalizeIndonesianPhone converts 08xx / +628xx / 8xx into digits starting with 62.
// Returns empty string and false if invalid.
func NormalizeIndonesianPhone(raw string) (string, bool) {
	var b strings.Builder
	for _, r := range raw {
		if unicode.IsDigit(r) {
			b.WriteRune(r)
		}
	}
	digits := b.String()
	if digits == "" {
		return "", false
	}
	switch {
	case strings.HasPrefix(digits, "0"):
		digits = "62" + digits[1:]
	case strings.HasPrefix(digits, "8"):
		digits = "62" + digits
	}
	if !strings.HasPrefix(digits, "62") || len(digits) < 10 || len(digits) > 15 {
		return "", false
	}
	return digits, true
}

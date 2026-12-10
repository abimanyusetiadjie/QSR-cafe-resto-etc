package staff

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/pkg/response"
)

// StaffView is the safe staff account representation returned to Back-Office Admin.
type StaffView struct {
	ID                uuid.UUID  `json:"id"`
	OutletID          *uuid.UUID `json:"outlet_id,omitempty"`
	AssignedStationID *uuid.UUID `json:"assigned_station_id,omitempty"`
	VendorID          *uuid.UUID `json:"vendor_id,omitempty"`
	FullName          string     `json:"full_name"`
	Email             string     `json:"email"`
	Role              string     `json:"role"`
	IsActive          bool       `json:"is_active"`
	HasManagerPin     bool       `json:"has_manager_pin"`
	CreatedAt         time.Time  `json:"created_at"`
}

// CreateStaffInput creates a new outlet staff member.
type CreateStaffInput struct {
	FullName          string     `json:"full_name" validate:"required,min=2,max=100"`
	Email             string     `json:"email" validate:"required,email,max=150"`
	Password          string     `json:"password" validate:"required,min=8,max=72"`
	Role              string     `json:"role" validate:"required,oneof=owner manager cashier kitchen vendor waiter"`
	AssignedStationID *uuid.UUID `json:"assigned_station_id"`
	VendorID          *uuid.UUID `json:"vendor_id"`
	ManagerPin        string     `json:"manager_pin" validate:"max=6"`
}

// UpdateStaffInput modifies an existing staff account, password, or 6-digit manager PIN.
type UpdateStaffInput struct {
	FullName          string     `json:"full_name" validate:"required,min=2,max=100"`
	Role              string     `json:"role" validate:"required,oneof=owner manager cashier kitchen vendor waiter"`
	AssignedStationID *uuid.UUID `json:"assigned_station_id"`
	VendorID          *uuid.UUID `json:"vendor_id"`
	IsActive          bool       `json:"is_active"`
	NewPassword       string     `json:"new_password" validate:"max=72"`
	NewManagerPin     string     `json:"new_manager_pin" validate:"max=6"`
}

// Service handles outlet staff account & Manager Void PIN lifecycle.
type Service struct {
	queries db.Querier
	log     *slog.Logger
}

// NewService constructs a staff Service.
func NewService(queries db.Querier, log *slog.Logger) *Service {
	return &Service{queries: queries, log: log}
}

func isValidSixDigitPin(pin string) bool {
	if len(pin) != 6 {
		return false
	}
	for _, r := range pin {
		if !unicode.IsDigit(r) {
			return false
		}
	}
	return true
}

// ListByOutlet lists all staff accounts scoped to outletID.
func (s *Service) ListByOutlet(ctx context.Context, outletID uuid.UUID) ([]StaffView, error) {
	rows, err := s.queries.ListStaffByOutlet(ctx, &outletID)
	if err != nil {
		return nil, fmt.Errorf("staff.ListByOutlet: %w", err)
	}
	out := make([]StaffView, 0, len(rows))
	for _, r := range rows {
		out = append(out, StaffView{
			ID:                r.ID,
			OutletID:          r.OutletID,
			AssignedStationID: r.AssignedStationID,
			VendorID:          r.VendorID,
			FullName:          r.FullName,
			Email:             r.Email,
			Role:              r.Role,
			IsActive:          r.IsActive,
			HasManagerPin:     r.HasManagerPin,
			CreatedAt:         r.CreatedAt,
		})
	}
	return out, nil
}

// Create inserts a new staff account under outletID, enforcing RBAC hierarchy.
func (s *Service) Create(ctx context.Context, outletID uuid.UUID, actorRole string, in CreateStaffInput) (StaffView, error) {
	if actorRole == "manager" && in.Role == "owner" {
		return StaffView{}, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Manager tidak dapat membuat akun dengan peran owner.", nil, nil)
	}

	o, err := s.queries.GetOutletByID(ctx, outletID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return StaffView{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return StaffView{}, fmt.Errorf("staff.Create: lookup outlet: %w", err)
	}

	passHash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		return StaffView{}, fmt.Errorf("staff.Create: hash password: %w", err)
	}

	var pinHash pgtype.Text
	cleanPin := strings.TrimSpace(in.ManagerPin)
	if cleanPin != "" {
		if !isValidSixDigitPin(cleanPin) {
			return StaffView{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Manager Void PIN wajib tepat 6 digit angka.", nil, nil)
		}
		hashed, hashErr := bcrypt.GenerateFromPassword([]byte(cleanPin), bcrypt.DefaultCost)
		if hashErr != nil {
			return StaffView{}, fmt.Errorf("staff.Create: hash manager pin: %w", hashErr)
		}
		pinHash = pgtype.Text{String: string(hashed), Valid: true}
	}

	tenantID := o.TenantID
	created, err := s.queries.CreateUser(ctx, db.CreateUserParams{
		TenantID:          &tenantID,
		OutletID:          &outletID,
		AssignedStationID: in.AssignedStationID,
		VendorID:          in.VendorID,
		FullName:          strings.TrimSpace(in.FullName),
		Email:             strings.ToLower(strings.TrimSpace(in.Email)),
		PasswordHash:      string(passHash),
		Role:              in.Role,
		ManagerPinHash:    pinHash,
	})
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return StaffView{}, response.NewAppError(http.StatusConflict, "DUPLICATE_EMAIL", "Email staf sudah terdaftar.", nil, err)
		}
		return StaffView{}, fmt.Errorf("staff.Create: insert user: %w", err)
	}

	return StaffView{
		ID:                created.ID,
		OutletID:          created.OutletID,
		AssignedStationID: created.AssignedStationID,
		VendorID:          created.VendorID,
		FullName:          created.FullName,
		Email:             created.Email,
		Role:              created.Role,
		IsActive:          created.IsActive,
		HasManagerPin:     created.ManagerPinHash.Valid && created.ManagerPinHash.String != "",
		CreatedAt:         created.CreatedAt,
	}, nil
}

// Update modifies a staff account, enforcing role boundaries & preventing self-deactivation.
func (s *Service) Update(ctx context.Context, outletID, actorUserID uuid.UUID, actorRole string, targetUserID uuid.UUID, in UpdateStaffInput) (StaffView, error) {
	existing, err := s.queries.GetStaffByIDAndOutlet(ctx, db.GetStaffByIDAndOutletParams{
		OutletID: &outletID,
		ID:       targetUserID,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return StaffView{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Akun staf tidak ditemukan di outlet ini.", nil, err)
		}
		return StaffView{}, fmt.Errorf("staff.Update: lookup staff: %w", err)
	}

	if actorRole == "manager" && (existing.Role == "owner" || in.Role == "owner") {
		return StaffView{}, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Manager tidak memiliki izin mengubah akun owner.", nil, nil)
	}
	if actorUserID == targetUserID && !in.IsActive {
		return StaffView{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Anda tidak dapat menonaktifkan akun Anda sendiri.", nil, nil)
	}

	var newPassHash string
	if strings.TrimSpace(in.NewPassword) != "" {
		if len(in.NewPassword) < 8 {
			return StaffView{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Password baru minimal 8 karakter.", nil, nil)
		}
		hashed, hashErr := bcrypt.GenerateFromPassword([]byte(in.NewPassword), bcrypt.DefaultCost)
		if hashErr != nil {
			return StaffView{}, fmt.Errorf("staff.Update: hash password: %w", hashErr)
		}
		newPassHash = string(hashed)
	}

	var newPinHash string
	cleanPin := strings.TrimSpace(in.NewManagerPin)
	if cleanPin != "" {
		if !isValidSixDigitPin(cleanPin) {
			return StaffView{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Manager Void PIN wajib tepat 6 digit angka.", nil, nil)
		}
		hashed, hashErr := bcrypt.GenerateFromPassword([]byte(cleanPin), bcrypt.DefaultCost)
		if hashErr != nil {
			return StaffView{}, fmt.Errorf("staff.Update: hash manager pin: %w", hashErr)
		}
		newPinHash = string(hashed)
	}

	updated, err := s.queries.UpdateStaffAccount(ctx, db.UpdateStaffAccountParams{
		OutletID:          &outletID,
		ID:                targetUserID,
		FullName:          strings.TrimSpace(in.FullName),
		Role:              in.Role,
		AssignedStationID: in.AssignedStationID,
		VendorID:          in.VendorID,
		IsActive:          in.IsActive,
		NewPasswordHash:   newPassHash,
		NewManagerPinHash: newPinHash,
	})
	if err != nil {
		return StaffView{}, fmt.Errorf("staff.Update: update user: %w", err)
	}

	return StaffView{
		ID:                updated.ID,
		OutletID:          updated.OutletID,
		AssignedStationID: updated.AssignedStationID,
		VendorID:          updated.VendorID,
		FullName:          updated.FullName,
		Email:             updated.Email,
		Role:              updated.Role,
		IsActive:          updated.IsActive,
		HasManagerPin:     updated.HasManagerPin,
		CreatedAt:         updated.CreatedAt,
	}, nil
}

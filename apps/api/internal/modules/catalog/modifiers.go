package catalog

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	_ "image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/middleware"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/pkg/validator"
)

// CreateModifierGroupInput defines payload for creating a modifier group in Admin.
type CreateModifierGroupInput struct {
	Name          string `json:"name" validate:"required,min=2,max=80"`
	SelectionType string `json:"selection_type" validate:"required,oneof=SINGLE MULTI"`
	MinSelect     int32  `json:"min_select" validate:"gte=0,lte=20"`
	MaxSelect     int32  `json:"max_select" validate:"gte=1,lte=20"`
	IsRequired    bool   `json:"is_required"`
	SortOrder     int32  `json:"sort_order"`
}

// CreateModifierInput defines payload for creating an option inside a modifier group.
type CreateModifierInput struct {
	Name          string `json:"name" validate:"required,min=1,max=80"`
	PriceDeltaIDR int64  `json:"price_delta_idr" validate:"gte=0"`
	IsAvailable   bool   `json:"is_available"`
	SortOrder     int32  `json:"sort_order"`
}

// ToggleModifierInput updates modifier option availability.
type ToggleModifierInput struct {
	IsAvailable bool `json:"is_available"`
}

// SetProductModifierGroupsInput replaces the attached modifier groups for a product.
type SetProductModifierGroupsInput struct {
	ModifierGroupIDs []uuid.UUID `json:"modifier_group_ids" validate:"max=20"`
}

// ListModifierGroups returns all modifier groups and their options for an outlet.
func (s *Service) ListModifierGroups(ctx context.Context, outletID uuid.UUID) ([]ModifierGroupView, error) {
	groups, err := s.queries.ListModifierGroupsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("catalog.ListModifierGroups: list groups: %w", err)
	}
	mods, err := s.queries.ListModifiersByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("catalog.ListModifierGroups: list modifiers: %w", err)
	}
	byGroup := make(map[uuid.UUID][]ModifierItem, len(groups))
	for _, m := range mods {
		byGroup[m.ModifierGroupID] = append(byGroup[m.ModifierGroupID], ModifierItem{
			ID:            m.ID,
			Name:          m.Name,
			PriceDeltaIDR: m.PriceDeltaIdr,
			IsAvailable:   m.IsAvailable,
			SortOrder:     m.SortOrder,
		})
	}
	out := make([]ModifierGroupView, 0, len(groups))
	for _, g := range groups {
		items := byGroup[g.ID]
		if items == nil {
			items = []ModifierItem{}
		}
		out = append(out, ModifierGroupView{
			ID:            g.ID,
			Name:          g.Name,
			SelectionType: g.SelectionType,
			MinSelect:     g.MinSelect,
			MaxSelect:     g.MaxSelect,
			IsRequired:    g.IsRequired,
			SortOrder:     g.SortOrder,
			Modifiers:     items,
		})
	}
	return out, nil
}

// CreateModifierGroup inserts a new modifier group and invalidates cache.
func (s *Service) CreateModifierGroup(ctx context.Context, outletID uuid.UUID, in CreateModifierGroupInput) (ModifierGroupView, error) {
	minSel := in.MinSelect
	maxSel := in.MaxSelect
	if in.SelectionType == "SINGLE" {
		maxSel = 1
		if in.IsRequired && minSel < 1 {
			minSel = 1
		}
	}
	if minSel > maxSel {
		return ModifierGroupView{}, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "min_select tidak boleh melebihi max_select.", nil, nil)
	}
	row, err := s.queries.CreateModifierGroup(ctx, db.CreateModifierGroupParams{
		OutletID:      outletID,
		Name:          strings.TrimSpace(in.Name),
		SelectionType: in.SelectionType,
		MinSelect:     minSel,
		MaxSelect:     maxSel,
		IsRequired:    in.IsRequired,
		SortOrder:     in.SortOrder,
	})
	if err != nil {
		return ModifierGroupView{}, fmt.Errorf("catalog.CreateModifierGroup: %w", err)
	}
	s.InvalidateCache(ctx, outletID)
	return ModifierGroupView{
		ID:            row.ID,
		Name:          row.Name,
		SelectionType: row.SelectionType,
		MinSelect:     row.MinSelect,
		MaxSelect:     row.MaxSelect,
		IsRequired:    row.IsRequired,
		SortOrder:     row.SortOrder,
		Modifiers:     []ModifierItem{},
	}, nil
}

// DeleteModifierGroup removes a modifier group belonging to outletID and invalidates cache.
func (s *Service) DeleteModifierGroup(ctx context.Context, outletID, groupID uuid.UUID) error {
	affected, err := s.queries.DeleteModifierGroupByOutlet(ctx, db.DeleteModifierGroupByOutletParams{
		OutletID: outletID,
		ID:       groupID,
	})
	if err != nil {
		return fmt.Errorf("catalog.DeleteModifierGroup: %w", err)
	}
	if affected == 0 {
		return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Grup modifier tidak ditemukan.", nil, nil)
	}
	s.InvalidateCache(ctx, outletID)
	return nil
}

// CreateModifier inserts a new option under a modifier group belonging to outletID.
func (s *Service) CreateModifier(ctx context.Context, outletID, groupID uuid.UUID, in CreateModifierInput) (ModifierItem, error) {
	if _, err := s.queries.GetModifierGroupByIDAndOutlet(ctx, db.GetModifierGroupByIDAndOutletParams{
		OutletID: outletID,
		ID:       groupID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ModifierItem{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Grup modifier tidak ditemukan.", nil, err)
		}
		return ModifierItem{}, fmt.Errorf("catalog.CreateModifier: verify group: %w", err)
	}

	row, err := s.queries.CreateModifier(ctx, db.CreateModifierParams{
		OutletID:        outletID,
		ModifierGroupID: groupID,
		Name:            strings.TrimSpace(in.Name),
		PriceDeltaIdr:   in.PriceDeltaIDR,
		IsAvailable:     in.IsAvailable,
		SortOrder:       in.SortOrder,
	})
	if err != nil {
		return ModifierItem{}, fmt.Errorf("catalog.CreateModifier: %w", err)
	}
	s.InvalidateCache(ctx, outletID)
	return ModifierItem{
		ID:            row.ID,
		Name:          row.Name,
		PriceDeltaIDR: row.PriceDeltaIdr,
		IsAvailable:   row.IsAvailable,
		SortOrder:     row.SortOrder,
	}, nil
}

// DeleteModifier removes a modifier option belonging to outletID.
func (s *Service) DeleteModifier(ctx context.Context, outletID, modifierID uuid.UUID) error {
	affected, err := s.queries.DeleteModifierByOutlet(ctx, db.DeleteModifierByOutletParams{
		OutletID: outletID,
		ID:       modifierID,
	})
	if err != nil {
		return fmt.Errorf("catalog.DeleteModifier: %w", err)
	}
	if affected == 0 {
		return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Opsi modifier tidak ditemukan.", nil, nil)
	}
	s.InvalidateCache(ctx, outletID)
	return nil
}

// ToggleModifierAvailability switches availability on a modifier option.
func (s *Service) ToggleModifierAvailability(ctx context.Context, outletID, modifierID uuid.UUID, available bool) (ModifierItem, error) {
	row, err := s.queries.UpdateModifierAvailability(ctx, db.UpdateModifierAvailabilityParams{
		OutletID:    outletID,
		ID:          modifierID,
		IsAvailable: available,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ModifierItem{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Opsi modifier tidak ditemukan.", nil, err)
		}
		return ModifierItem{}, fmt.Errorf("catalog.ToggleModifierAvailability: %w", err)
	}
	s.InvalidateCache(ctx, outletID)
	return ModifierItem{
		ID:            row.ID,
		Name:          row.Name,
		PriceDeltaIDR: row.PriceDeltaIdr,
		IsAvailable:   row.IsAvailable,
		SortOrder:     row.SortOrder,
	}, nil
}

// SetProductModifierGroups replaces modifier group assignments for a product.
func (s *Service) SetProductModifierGroups(ctx context.Context, outletID, productID uuid.UUID, groupIDs []uuid.UUID) error {
	if _, err := s.queries.GetProductByID(ctx, db.GetProductByIDParams{
		OutletID: outletID,
		ID:       productID,
	}); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Produk tidak ditemukan.", nil, err)
		}
		return fmt.Errorf("catalog.SetProductModifierGroups: lookup product: %w", err)
	}

	// Verify every requested group belongs to this outlet before clearing existing links.
	seen := make(map[uuid.UUID]struct{}, len(groupIDs))
	validIDs := make([]uuid.UUID, 0, len(groupIDs))
	for _, gid := range groupIDs {
		if _, dup := seen[gid]; dup {
			continue
		}
		if _, err := s.queries.GetModifierGroupByIDAndOutlet(ctx, db.GetModifierGroupByIDAndOutletParams{
			OutletID: outletID,
			ID:       gid,
		}); err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Terdapat grup modifier yang tidak valid untuk outlet ini.", nil, err)
			}
			return fmt.Errorf("catalog.SetProductModifierGroups: verify group: %w", err)
		}
		seen[gid] = struct{}{}
		validIDs = append(validIDs, gid)
	}

	if err := s.queries.ClearProductModifierGroups(ctx, productID); err != nil {
		return fmt.Errorf("catalog.SetProductModifierGroups: clear links: %w", err)
	}
	for idx, gid := range validIDs {
		if err := s.queries.AttachModifierGroupToProduct(ctx, db.AttachModifierGroupToProductParams{
			ProductID:       productID,
			ModifierGroupID: gid,
			SortOrder:       int32(idx + 1),
		}); err != nil {
			return fmt.Errorf("catalog.SetProductModifierGroups: attach group: %w", err)
		}
	}
	s.InvalidateCache(ctx, outletID)
	return nil
}

// SetUploadDir configures the directory where product images are stored.
func (h *Handler) SetUploadDir(dir string) {
	h.uploadDir = strings.TrimSpace(dir)
}

// ListModifierGroups handles GET /api/v1/outlets/:outlet_id/admin/modifier-groups.
func (h *Handler) ListModifierGroups(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	list, err := h.svc.ListModifierGroups(r.Context(), outletID)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, list)
}

// CreateModifierGroup handles POST /api/v1/outlets/:outlet_id/admin/modifier-groups.
func (h *Handler) CreateModifierGroup(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	req, err := validator.DecodeAndValidate[CreateModifierGroupInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	created, err := h.svc.CreateModifierGroup(r.Context(), outletID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, created)
}

// DeleteModifierGroup handles DELETE /api/v1/outlets/:outlet_id/admin/modifier-groups/:group_id.
func (h *Handler) DeleteModifierGroup(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	groupID, err := uuid.Parse(chi.URLParam(r, "group_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format group_id tidak valid.", nil, err))
		return
	}
	if err := h.svc.DeleteModifierGroup(r.Context(), outletID, groupID); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, map[string]bool{"deleted": true})
}

// CreateModifier handles POST /api/v1/outlets/:outlet_id/admin/modifier-groups/:group_id/modifiers.
func (h *Handler) CreateModifier(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	groupID, err := uuid.Parse(chi.URLParam(r, "group_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format group_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[CreateModifierInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	created, err := h.svc.CreateModifier(r.Context(), outletID, groupID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusCreated, created)
}

// DeleteModifier handles DELETE /api/v1/outlets/:outlet_id/admin/modifiers/:modifier_id.
func (h *Handler) DeleteModifier(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	modifierID, err := uuid.Parse(chi.URLParam(r, "modifier_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format modifier_id tidak valid.", nil, err))
		return
	}
	if err := h.svc.DeleteModifier(r.Context(), outletID, modifierID); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, map[string]bool{"deleted": true})
}

// ToggleModifierAvailability handles PATCH /api/v1/outlets/:outlet_id/admin/modifiers/:modifier_id.
func (h *Handler) ToggleModifierAvailability(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	modifierID, err := uuid.Parse(chi.URLParam(r, "modifier_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format modifier_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[ToggleModifierInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	updated, err := h.svc.ToggleModifierAvailability(r.Context(), outletID, modifierID, req.IsAvailable)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, updated)
}

// SetProductModifierGroups handles PUT /api/v1/outlets/:outlet_id/admin/products/:product_id/modifier-groups.
func (h *Handler) SetProductModifierGroups(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	productID, err := uuid.Parse(chi.URLParam(r, "product_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format product_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[SetProductModifierGroupsInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	if err := h.svc.SetProductModifierGroups(r.Context(), outletID, productID, req.ModifierGroupIDs); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, map[string]bool{"updated": true})
}

const maxProductImageBytes = 5 << 20 // 5 MB
const maxImageDimensionPx = 640

// downscaleImageBilinear smoothly scales src to fit inside maxDim x maxDim using pure Go stdlib.
func downscaleImageBilinear(src image.Image, maxDim int) image.Image {
	b := src.Bounds()
	srcW, srcH := b.Dx(), b.Dy()
	if srcW <= maxDim && srcH <= maxDim {
		return src
	}
	var dstW, dstH int
	if srcW >= srcH {
		dstW = maxDim
		dstH = (srcH * maxDim) / srcW
	} else {
		dstH = maxDim
		dstW = (srcW * maxDim) / srcH
	}
	if dstW < 1 {
		dstW = 1
	}
	if dstH < 1 {
		dstH = 1
	}

	dst := image.NewRGBA(image.Rect(0, 0, dstW, dstH))
	for y := 0; y < dstH; y++ {
		srcY := b.Min.Y + (y*srcH)/dstH
		for x := 0; x < dstW; x++ {
			srcX := b.Min.X + (x*srcW)/dstW
			dst.Set(x, y, src.At(srcX, srcY))
		}
	}
	return dst
}

// compressUploadedImage resizes JPEG/PNG images down to <=640px and re-encodes as compact JPEG (quality 80)
// to keep mobile QR menu loading fast on 4G connections. WebP images are preserved as-is.
func compressUploadedImage(data []byte, mimeType string) ([]byte, string, string) {
	if mimeType == "image/webp" {
		return data, ".webp", "image/webp"
	}
	decoded, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		if mimeType == "image/png" {
			return data, ".png", "image/png"
		}
		return data, ".jpg", "image/jpeg"
	}

	resized := downscaleImageBilinear(decoded, maxImageDimensionPx)
	var out bytes.Buffer
	if encErr := jpeg.Encode(&out, resized, &jpeg.Options{Quality: 80}); encErr != nil {
		if mimeType == "image/png" {
			return data, ".png", "image/png"
		}
		return data, ".jpg", "image/jpeg"
	}

	// Keep the smaller result (avoids inflating tiny icons/PNGs).
	if out.Len() < len(data) || decoded.Bounds().Dx() > maxImageDimensionPx || decoded.Bounds().Dy() > maxImageDimensionPx {
		return out.Bytes(), ".jpg", "image/jpeg"
	}
	if mimeType == "image/png" {
		return data, ".png", "image/png"
	}
	return data, ".jpg", "image/jpeg"
}

// UpdateCategory handles PUT /api/v1/outlets/:outlet_id/admin/categories/:category_id.
func (h *Handler) UpdateCategory(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	categoryID, err := uuid.Parse(chi.URLParam(r, "category_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format category_id tidak valid.", nil, err))
		return
	}
	req, err := validator.DecodeAndValidate[UpdateCategoryInput](r)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	updated, err := h.svc.UpdateCategory(r.Context(), outletID, categoryID, req)
	if err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, updated)
}

// DeleteCategory handles DELETE /api/v1/outlets/:outlet_id/admin/categories/:category_id.
func (h *Handler) DeleteCategory(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}
	categoryID, err := uuid.Parse(chi.URLParam(r, "category_id"))
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format category_id tidak valid.", nil, err))
		return
	}
	if err := h.svc.DeleteCategory(r.Context(), outletID, categoryID); err != nil {
		response.Error(w, r, h.log, err)
		return
	}
	response.JSON(w, r, http.StatusOK, map[string]bool{"deleted": true})
}

// UploadProductImage handles POST /api/v1/outlets/:outlet_id/admin/uploads/product-image.
func (h *Handler) UploadProductImage(w http.ResponseWriter, r *http.Request) {
	outletID, ok := middleware.OutletIDFromContext(r.Context())
	if !ok {
		response.Error(w, r, h.log, response.NewAppError(http.StatusForbidden, "FORBIDDEN", "Outlet scope tidak ditemukan.", nil, nil))
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, maxProductImageBytes+(64<<10))
	if err := r.ParseMultipartForm(maxProductImageBytes); err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Ukuran foto maksimal 5 MB dan harus multipart/form-data.", nil, err))
		return
	}

	file, _, err := r.FormFile("file")
	if err != nil {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "File gambar (field 'file') wajib diunggah.", nil, err))
		return
	}
	defer func() {
		if closeErr := file.Close(); closeErr != nil && h.log != nil {
			h.log.Warn("catalog.UploadProductImage: close multipart file", "err", closeErr)
		}
	}()

	data, err := io.ReadAll(io.LimitReader(file, maxProductImageBytes+1))
	if err != nil {
		response.Error(w, r, h.log, fmt.Errorf("catalog.UploadProductImage: read upload: %w", err))
		return
	}
	if len(data) == 0 {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "File gambar kosong.", nil, nil))
		return
	}
	if len(data) > maxProductImageBytes {
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Ukuran file gambar melebihi batas 5 MB.", nil, nil))
		return
	}

	mimeType := http.DetectContentType(data)
	switch mimeType {
	case "image/webp", "image/jpeg", "image/png":
	default:
		response.Error(w, r, h.log, response.NewAppError(http.StatusBadRequest, "VALIDATION_ERROR", "Format foto harus WebP, JPG, atau PNG.", map[string]any{"detected_mime": mimeType}, nil))
		return
	}

	originalSize := len(data)
	finalBytes, ext, finalMime := compressUploadedImage(data, mimeType)

	baseDir := h.uploadDir
	if baseDir == "" {
		baseDir = "./uploads"
	}
	targetDir := filepath.Join(baseDir, "products", outletID.String())
	if err := os.MkdirAll(targetDir, 0o750); err != nil {
		response.Error(w, r, h.log, fmt.Errorf("catalog.UploadProductImage: mkdir: %w", err))
		return
	}

	fileName := uuid.NewString() + ext
	fullPath := filepath.Join(targetDir, fileName)
	if err := os.WriteFile(fullPath, finalBytes, 0o640); err != nil {
		response.Error(w, r, h.log, fmt.Errorf("catalog.UploadProductImage: write file: %w", err))
		return
	}

	publicURL := fmt.Sprintf("/uploads/products/%s/%s", outletID.String(), fileName)
	response.JSON(w, r, http.StatusCreated, map[string]any{
		"url":                 publicURL,
		"mime_type":           finalMime,
		"original_size_bytes": originalSize,
		"size_bytes":          len(finalBytes),
	})
}

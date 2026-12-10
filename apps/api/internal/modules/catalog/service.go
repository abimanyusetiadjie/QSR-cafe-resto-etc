package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/redis/go-redis/v9"

	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/pkg/response"
	"qsr-o2o/api/internal/ws"
)

const catalogCacheTTL = 2 * time.Minute

// ModifierItem is a public modifier option inside a ModifierGroupView.
type ModifierItem struct {
	ID            uuid.UUID `json:"id"`
	Name          string    `json:"name"`
	PriceDeltaIDR int64     `json:"price_delta_idr"`
	IsAvailable   bool      `json:"is_available"`
	SortOrder     int32     `json:"sort_order"`
}

// ModifierGroupView represents a modifier group attached to a product.
type ModifierGroupView struct {
	ID            uuid.UUID      `json:"id"`
	Name          string         `json:"name"`
	SelectionType string         `json:"selection_type"`
	MinSelect     int32          `json:"min_select"`
	MaxSelect     int32          `json:"max_select"`
	IsRequired    bool           `json:"is_required"`
	SortOrder     int32          `json:"sort_order"`
	Modifiers     []ModifierItem `json:"modifiers"`
}

// ProductView is the public menu item schema returned to Customer PWA & POS.
type ProductView struct {
	ID                  uuid.UUID           `json:"id"`
	CategoryID          uuid.UUID           `json:"category_id"`
	StationID           *uuid.UUID          `json:"station_id,omitempty"`
	VendorID            *uuid.UUID          `json:"vendor_id,omitempty"`
	SKU                 string              `json:"sku"`
	Name                string              `json:"name"`
	Description         string              `json:"description"`
	ImageWebPURL        string              `json:"image_webp_url"`
	PriceIDR            int64               `json:"price_idr"`
	CostIDR             int64               `json:"cost_idr"`
	TrackStock          bool                `json:"track_stock"`
	DailyStock          int32               `json:"daily_stock"`
	IsAvailable         bool                `json:"is_available"`
	IsUpsellRecommended bool                `json:"is_upsell_recommended"`
	SortOrder           int32               `json:"sort_order"`
	PricingUnit         string              `json:"pricing_unit"`
	DefaultWeightGrams  int32               `json:"default_weight_grams"`
	MinWeightGrams      int32               `json:"min_weight_grams"`
	WeightStepGrams     int32               `json:"weight_step_grams"`
	ModifierGroups      []ModifierGroupView `json:"modifier_groups"`
}

// CategoryView is a public menu category.
type CategoryView struct {
	ID        uuid.UUID  `json:"id"`
	VendorID  *uuid.UUID `json:"vendor_id,omitempty"`
	Name      string     `json:"name"`
	SortOrder int32      `json:"sort_order"`
}

// PublicVendorView exposes active Food Court tenant metadata to Customer PWA & POS.
type PublicVendorView struct {
	ID            uuid.UUID `json:"id"`
	Name          string    `json:"name"`
	Slug          string    `json:"slug"`
	CommissionBPS int32     `json:"commission_bps"`
}

// PublicCatalogResponse is cached in Redis per outlet_id for sub-100ms p95 latency.
type PublicCatalogResponse struct {
	OutletID       uuid.UUID          `json:"outlet_id"`
	Vendors        []PublicVendorView `json:"vendors"`
	Categories     []CategoryView     `json:"categories"`
	Products       []ProductView      `json:"products"`
	UpsellProducts []ProductView      `json:"upsell_products"`
	GeneratedAt    time.Time          `json:"generated_at"`
}

// CreateCategoryInput creates a new menu category in Admin.
type CreateCategoryInput struct {
	VendorID  *uuid.UUID `json:"vendor_id"`
	Name      string     `json:"name" validate:"required,min=2,max=80"`
	SortOrder int32      `json:"sort_order"`
}

// CreateProductInput creates a new menu product in Admin.
type CreateProductInput struct {
	CategoryID          uuid.UUID  `json:"category_id" validate:"required"`
	StationID           *uuid.UUID `json:"station_id"`
	VendorID            *uuid.UUID `json:"vendor_id"`
	SKU                 string     `json:"sku" validate:"max=40"`
	Name                string     `json:"name" validate:"required,min=2,max=120"`
	Description         string     `json:"description" validate:"max=400"`
	ImageWebPURL        string     `json:"image_webp_url" validate:"max=500"`
	PriceIDR            int64      `json:"price_idr" validate:"gte=0"`
	CostIDR             int64      `json:"cost_idr" validate:"gte=0"`
	TrackStock          bool       `json:"track_stock"`
	DailyStock          int32      `json:"daily_stock" validate:"gte=0"`
	IsAvailable         bool       `json:"is_available"`
	IsUpsellRecommended bool       `json:"is_upsell_recommended"`
	SortOrder           int32      `json:"sort_order"`
	PricingUnit         string     `json:"pricing_unit" validate:"omitempty,oneof=PORTION PER_100G"`
	DefaultWeightGrams  int32      `json:"default_weight_grams" validate:"gte=0,lte=20000"`
	MinWeightGrams      int32      `json:"min_weight_grams" validate:"gte=0,lte=20000"`
	WeightStepGrams     int32      `json:"weight_step_grams" validate:"gte=0,lte=5000"`
}

// UpdateStockInput allows managers/owners to toggle stock quickly.
type UpdateStockInput struct {
	TrackStock  bool  `json:"track_stock"`
	DailyStock  int32 `json:"daily_stock" validate:"gte=0"`
	IsAvailable bool  `json:"is_available"`
}

// QuickToggleAvailabilityInput is the 1-tap "86 / Habis" payload for KDS, Waiter, and POS.
type QuickToggleAvailabilityInput struct {
	IsAvailable bool  `json:"is_available"`
	RestockQty  int32 `json:"restock_qty" validate:"gte=0,lte=9999"`
}

// Service manages menu catalogs and Redis caching.
type Service struct {
	queries db.Querier
	redis   *redis.Client
	hub     *ws.Hub
	log     *slog.Logger
}

// NewService creates a catalog Service.
func NewService(queries db.Querier, rdb *redis.Client, log *slog.Logger) *Service {
	return &Service{queries: queries, redis: rdb, log: log}
}

// SetHub attaches the WebSocket Hub so 1-tap 86 stock toggles broadcast live across POS, KDS, and Waiter.
func (s *Service) SetHub(hub *ws.Hub) {
	s.hub = hub
}

func cacheKey(outletID uuid.UUID) string {
	return "catalog:v2:" + outletID.String()
}

// GetPublicCatalogBySlug resolves the outlet slug and returns its cached menu catalog,
// optionally filtered by vendorSlug for FOODCOURT_MULTI_TENANT outlets.
func (s *Service) GetPublicCatalogBySlug(ctx context.Context, slug, vendorSlug string) (*PublicCatalogResponse, error) {
	o, err := s.queries.GetOutletBySlug(ctx, strings.TrimSpace(slug))
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Outlet tidak ditemukan.", nil, err)
		}
		return nil, fmt.Errorf("catalog.GetPublicCatalogBySlug: lookup outlet: %w", err)
	}
	full, err := s.GetPublicCatalog(ctx, o.ID)
	if err != nil {
		return nil, err
	}
	cleanVendor := strings.TrimSpace(vendorSlug)
	if cleanVendor == "" {
		return full, nil
	}
	var targetVendorID *uuid.UUID
	for _, v := range full.Vendors {
		if strings.EqualFold(v.Slug, cleanVendor) {
			id := v.ID
			targetVendorID = &id
			break
		}
	}
	if targetVendorID == nil {
		return &PublicCatalogResponse{
			OutletID:       full.OutletID,
			Vendors:        full.Vendors,
			Categories:     []CategoryView{},
			Products:       []ProductView{},
			UpsellProducts: []ProductView{},
			GeneratedAt:    full.GeneratedAt,
		}, nil
	}
	filteredProducts := make([]ProductView, 0)
	filteredCatIDs := make(map[uuid.UUID]struct{})
	for _, p := range full.Products {
		if p.VendorID != nil && *p.VendorID == *targetVendorID {
			filteredProducts = append(filteredProducts, p)
			filteredCatIDs[p.CategoryID] = struct{}{}
		}
	}
	filteredCategories := make([]CategoryView, 0)
	for _, c := range full.Categories {
		if (c.VendorID != nil && *c.VendorID == *targetVendorID) {
			filteredCategories = append(filteredCategories, c)
		} else if _, used := filteredCatIDs[c.ID]; used {
			filteredCategories = append(filteredCategories, c)
		}
	}
	filteredUpsells := make([]ProductView, 0)
	for _, up := range full.UpsellProducts {
		if up.VendorID != nil && *up.VendorID == *targetVendorID {
			filteredUpsells = append(filteredUpsells, up)
		}
	}
	return &PublicCatalogResponse{
		OutletID:       full.OutletID,
		Vendors:        full.Vendors,
		Categories:     filteredCategories,
		Products:       filteredProducts,
		UpsellProducts: filteredUpsells,
		GeneratedAt:    full.GeneratedAt,
	}, nil
}

// GetPublicCatalog fetches the assembled catalog from Redis first, falling back to PostgreSQL.
func (s *Service) GetPublicCatalog(ctx context.Context, outletID uuid.UUID) (*PublicCatalogResponse, error) {
	if s.redis != nil {
		raw, err := s.redis.Get(ctx, cacheKey(outletID)).Bytes()
		if err == nil && len(raw) > 0 {
			var cached PublicCatalogResponse
			if unmarshalErr := json.Unmarshal(raw, &cached); unmarshalErr == nil {
				return &cached, nil
			}
		} else if err != nil && !errors.Is(err, redis.Nil) && s.log != nil {
			s.log.Warn("catalog.GetPublicCatalog: redis get failed, falling back to db", "outlet_id", outletID, "err", err)
		}
	}

	vendors, err := s.queries.ListActiveFoodcourtVendorsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("catalog.GetPublicCatalog: list vendors: %w", err)
	}
	vendorViews := make([]PublicVendorView, 0, len(vendors))
	for _, v := range vendors {
		vendorViews = append(vendorViews, PublicVendorView{
			ID:            v.ID,
			Name:          v.Name,
			Slug:          v.Slug,
			CommissionBPS: v.CommissionBps,
		})
	}

	categories, err := s.queries.ListCategoriesByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("catalog.GetPublicCatalog: list categories: %w", err)
	}
	products, err := s.queries.ListProductsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("catalog.GetPublicCatalog: list products: %w", err)
	}
	groups, err := s.queries.ListModifierGroupsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("catalog.GetPublicCatalog: list modifier groups: %w", err)
	}
	modifiers, err := s.queries.ListModifiersByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("catalog.GetPublicCatalog: list modifiers: %w", err)
	}
	links, err := s.queries.ListProductModifierGroupsByOutlet(ctx, outletID)
	if err != nil {
		return nil, fmt.Errorf("catalog.GetPublicCatalog: list product modifier links: %w", err)
	}

	modsByGroup := make(map[uuid.UUID][]ModifierItem, len(groups))
	for _, m := range modifiers {
		modsByGroup[m.ModifierGroupID] = append(modsByGroup[m.ModifierGroupID], ModifierItem{
			ID:            m.ID,
			Name:          m.Name,
			PriceDeltaIDR: m.PriceDeltaIdr,
			IsAvailable:   m.IsAvailable,
			SortOrder:     m.SortOrder,
		})
	}

	groupMap := make(map[uuid.UUID]ModifierGroupView, len(groups))
	for _, g := range groups {
		items := modsByGroup[g.ID]
		if items == nil {
			items = []ModifierItem{}
		}
		groupMap[g.ID] = ModifierGroupView{
			ID:            g.ID,
			Name:          g.Name,
			SelectionType: g.SelectionType,
			MinSelect:     g.MinSelect,
			MaxSelect:     g.MaxSelect,
			IsRequired:    g.IsRequired,
			SortOrder:     g.SortOrder,
			Modifiers:     items,
		}
	}

	groupsByProduct := make(map[uuid.UUID][]ModifierGroupView, len(products))
	for _, link := range links {
		if gv, ok := groupMap[link.ModifierGroupID]; ok {
			groupsByProduct[link.ProductID] = append(groupsByProduct[link.ProductID], gv)
		}
	}

	catViews := make([]CategoryView, 0, len(categories))
	for _, c := range categories {
		catViews = append(catViews, CategoryView{
			ID:        c.ID,
			VendorID:  c.VendorID,
			Name:      c.Name,
			SortOrder: c.SortOrder,
		})
	}

	prodViews := make([]ProductView, 0, len(products))
	upsellViews := make([]ProductView, 0)
	for _, p := range products {
		pGroups := groupsByProduct[p.ID]
		if pGroups == nil {
			pGroups = []ModifierGroupView{}
		}
		pv := ProductView{
			ID:                  p.ID,
			CategoryID:          p.CategoryID,
			StationID:           p.StationID,
			VendorID:            p.VendorID,
			SKU:                 p.Sku,
			Name:                p.Name,
			Description:         p.Description,
			ImageWebPURL:        p.ImageWebpUrl,
			PriceIDR:            p.PriceIdr,
			CostIDR:             p.CostIdr,
			TrackStock:          p.TrackStock,
			DailyStock:          p.DailyStock,
			IsAvailable:         p.IsAvailable,
			IsUpsellRecommended: p.IsUpsellRecommended,
			SortOrder:           p.SortOrder,
			PricingUnit:         p.PricingUnit,
			DefaultWeightGrams:  p.DefaultWeightGrams,
			MinWeightGrams:      p.MinWeightGrams,
			WeightStepGrams:     p.WeightStepGrams,
			ModifierGroups:      pGroups,
		}
		prodViews = append(prodViews, pv)
		if pv.IsUpsellRecommended && pv.IsAvailable && (!pv.TrackStock || pv.DailyStock > 0) {
			upsellViews = append(upsellViews, pv)
		}
	}

	res := &PublicCatalogResponse{
		OutletID:       outletID,
		Vendors:        vendorViews,
		Categories:     catViews,
		Products:       prodViews,
		UpsellProducts: upsellViews,
		GeneratedAt:    time.Now().UTC(),
	}

	if s.redis != nil {
		if encoded, err := json.Marshal(res); err == nil {
			if setErr := s.redis.Set(ctx, cacheKey(outletID), encoded, catalogCacheTTL).Err(); setErr != nil && s.log != nil {
				s.log.Warn("catalog.GetPublicCatalog: redis set failed", "outlet_id", outletID, "err", setErr)
			}
		}
	}

	return res, nil
}

// InvalidateCache removes the cached catalog for an outlet from Redis.
func (s *Service) InvalidateCache(ctx context.Context, outletID uuid.UUID) {
	if s.redis == nil {
		return
	}
	if err := s.redis.Del(ctx, cacheKey(outletID)).Err(); err != nil && s.log != nil {
		s.log.Warn("catalog.InvalidateCache: redis del failed", "outlet_id", outletID, "err", err)
	}
}

// UpdateProductStock updates daily stock & availability and invalidates Redis cache.
func (s *Service) UpdateProductStock(ctx context.Context, outletID, productID uuid.UUID, in UpdateStockInput) (db.Product, error) {
	row, err := s.queries.UpdateProductAvailabilityAndStock(ctx, db.UpdateProductAvailabilityAndStockParams{
		OutletID:    outletID,
		ID:          productID,
		TrackStock:  in.TrackStock,
		DailyStock:  in.DailyStock,
		IsAvailable: in.IsAvailable,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.Product{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Produk tidak ditemukan.", nil, err)
		}
		return db.Product{}, fmt.Errorf("catalog.UpdateProductStock: %w", err)
	}
	s.InvalidateCache(ctx, outletID)
	s.broadcastAvailabilityUpdate(outletID, row)
	return row, nil
}

// QuickToggleAvailability implements 1-tap "86 / Habis" from KDS, Waiter, or POS.
func (s *Service) QuickToggleAvailability(
	ctx context.Context,
	outletID, productID uuid.UUID,
	in QuickToggleAvailabilityInput,
) (db.Product, error) {
	row, err := s.queries.QuickToggleProductAvailability(ctx, db.QuickToggleProductAvailabilityParams{
		OutletID:    outletID,
		ID:          productID,
		IsAvailable: in.IsAvailable,
		RestockQty:  in.RestockQty,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.Product{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Produk tidak ditemukan.", nil, err)
		}
		return db.Product{}, fmt.Errorf("catalog.QuickToggleAvailability: %w", err)
	}
	s.InvalidateCache(ctx, outletID)
	s.broadcastAvailabilityUpdate(outletID, row)
	return row, nil
}

func (s *Service) broadcastAvailabilityUpdate(outletID uuid.UUID, prod db.Product) {
	if s.hub == nil {
		return
	}
	s.hub.BroadcastOutlet(outletID, nil, ws.Event{
		Type:      ws.EventMenuAvailabilityUpdated,
		OutletID:  outletID,
		Timestamp: time.Now().UTC(),
		Payload: map[string]any{
			"product_id":   prod.ID,
			"product_name": prod.Name,
			"is_available": prod.IsAvailable,
			"track_stock":  prod.TrackStock,
			"daily_stock":  prod.DailyStock,
		},
	})
}

func normalizePricingUnitFields(in CreateProductInput) (string, int32, int32, int32) {
	unit := strings.ToUpper(strings.TrimSpace(in.PricingUnit))
	if unit != "PER_100G" {
		return "PORTION", 0, 0, 100
	}
	step := in.WeightStepGrams
	if step <= 0 {
		step = 50
	}
	minW := in.MinWeightGrams
	if minW <= 0 {
		minW = 200
	}
	defW := in.DefaultWeightGrams
	if defW < minW {
		defW = minW
	}
	return "PER_100G", defW, minW, step
}

// CreateCategory inserts a new category for outletID and invalidates catalog cache.
func (s *Service) CreateCategory(ctx context.Context, outletID uuid.UUID, in CreateCategoryInput) (db.Category, error) {
	row, err := s.queries.CreateCategory(ctx, db.CreateCategoryParams{
		OutletID:  outletID,
		VendorID:  in.VendorID,
		Name:      strings.TrimSpace(in.Name),
		SortOrder: in.SortOrder,
	})
	if err != nil {
		return db.Category{}, fmt.Errorf("catalog.CreateCategory: %w", err)
	}
	s.InvalidateCache(ctx, outletID)
	return row, nil
}

// CreateProduct inserts a new product for outletID and invalidates catalog cache.
func (s *Service) CreateProduct(ctx context.Context, outletID uuid.UUID, in CreateProductInput) (db.Product, error) {
	pricingUnit, defW, minW, stepW := normalizePricingUnitFields(in)
	row, err := s.queries.CreateProduct(ctx, db.CreateProductParams{
		OutletID:            outletID,
		CategoryID:          in.CategoryID,
		StationID:           in.StationID,
		VendorID:            in.VendorID,
		Sku:                 strings.TrimSpace(in.SKU),
		Name:                strings.TrimSpace(in.Name),
		Description:         strings.TrimSpace(in.Description),
		ImageWebpUrl:        strings.TrimSpace(in.ImageWebPURL),
		PriceIdr:            in.PriceIDR,
		CostIdr:             in.CostIDR,
		TrackStock:          in.TrackStock,
		DailyStock:          in.DailyStock,
		IsAvailable:         in.IsAvailable,
		IsUpsellRecommended: in.IsUpsellRecommended,
		SortOrder:           in.SortOrder,
		PricingUnit:         pricingUnit,
		DefaultWeightGrams:  defW,
		MinWeightGrams:      minW,
		WeightStepGrams:     stepW,
	})
	if err != nil {
		return db.Product{}, fmt.Errorf("catalog.CreateProduct: %w", err)
	}
	s.InvalidateCache(ctx, outletID)
	return row, nil
}

// UpdateProduct updates product details for outletID and invalidates catalog cache.
func (s *Service) UpdateProduct(ctx context.Context, outletID, productID uuid.UUID, in CreateProductInput) (db.Product, error) {
	pricingUnit, defW, minW, stepW := normalizePricingUnitFields(in)
	row, err := s.queries.UpdateProductDetails(ctx, db.UpdateProductDetailsParams{
		OutletID:            outletID,
		ID:                  productID,
		CategoryID:          in.CategoryID,
		StationID:           in.StationID,
		VendorID:            in.VendorID,
		Sku:                 strings.TrimSpace(in.SKU),
		Name:                strings.TrimSpace(in.Name),
		Description:         strings.TrimSpace(in.Description),
		ImageWebpUrl:        strings.TrimSpace(in.ImageWebPURL),
		PriceIdr:            in.PriceIDR,
		CostIdr:             in.CostIDR,
		TrackStock:          in.TrackStock,
		DailyStock:          in.DailyStock,
		IsAvailable:         in.IsAvailable,
		IsUpsellRecommended: in.IsUpsellRecommended,
		SortOrder:           in.SortOrder,
		PricingUnit:         pricingUnit,
		DefaultWeightGrams:  defW,
		MinWeightGrams:      minW,
		WeightStepGrams:     stepW,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.Product{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Produk tidak ditemukan.", nil, err)
		}
		return db.Product{}, fmt.Errorf("catalog.UpdateProduct: %w", err)
	}
	s.InvalidateCache(ctx, outletID)
	return row, nil
}

// UpdateCategoryInput modifies a category's name, sort order, or active flag.
type UpdateCategoryInput struct {
	Name      string `json:"name" validate:"required,min=2,max=80"`
	SortOrder int32  `json:"sort_order"`
	IsActive  bool   `json:"is_active"`
}

// UpdateCategory updates an existing category and invalidates Redis catalog cache.
func (s *Service) UpdateCategory(ctx context.Context, outletID, categoryID uuid.UUID, in UpdateCategoryInput) (db.Category, error) {
	row, err := s.queries.UpdateCategoryByOutlet(ctx, db.UpdateCategoryByOutletParams{
		OutletID:  outletID,
		ID:        categoryID,
		Name:      strings.TrimSpace(in.Name),
		SortOrder: in.SortOrder,
		IsActive:  in.IsActive,
	})
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return db.Category{}, response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Kategori tidak ditemukan.", nil, err)
		}
		return db.Category{}, fmt.Errorf("catalog.UpdateCategory: %w", err)
	}
	s.InvalidateCache(ctx, outletID)
	return row, nil
}

// DeleteCategory deactivates a category and invalidates Redis catalog cache.
func (s *Service) DeleteCategory(ctx context.Context, outletID, categoryID uuid.UUID) error {
	affected, err := s.queries.DeleteCategoryByOutlet(ctx, db.DeleteCategoryByOutletParams{
		OutletID: outletID,
		ID:       categoryID,
	})
	if err != nil {
		return fmt.Errorf("catalog.DeleteCategory: %w", err)
	}
	if affected == 0 {
		return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Kategori tidak ditemukan.", nil, nil)
	}
	s.InvalidateCache(ctx, outletID)
	return nil
}

// DeleteProduct soft-deletes a product for outletID and invalidates catalog cache.
func (s *Service) DeleteProduct(ctx context.Context, outletID, productID uuid.UUID) error {
	affected, err := s.queries.SoftDeleteProduct(ctx, db.SoftDeleteProductParams{
		OutletID: outletID,
		ID:       productID,
	})
	if err != nil {
		return fmt.Errorf("catalog.DeleteProduct: %w", err)
	}
	if affected == 0 {
		return response.NewAppError(http.StatusNotFound, "NOT_FOUND", "Produk tidak ditemukan.", nil, nil)
	}
	s.InvalidateCache(ctx, outletID)
	return nil
}

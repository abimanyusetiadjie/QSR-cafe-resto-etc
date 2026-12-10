package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"os"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"qsr-o2o/api/internal/config"
	"qsr-o2o/api/internal/db"
	"qsr-o2o/api/internal/modules/outlet"
	"qsr-o2o/api/internal/pkg/logger"
)

// Seed populates a realistic QSR_PAY_FIRST demo outlet ("kedai-nusantara") idempotently.
func main() {
	cfg, err := config.Load()
	if err != nil {
		slog.New(slog.NewJSONHandler(os.Stderr, nil)).Error("seed failed to load config", "err", err)
		os.Exit(1)
	}
	log := logger.New(cfg.AppEnv)

	cryptoHelper, err := config.NewCrypto(cfg.EncryptionMasterKey)
	if err != nil {
		log.Error("seed crypto init failed", "err", err)
		os.Exit(1)
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Error("seed failed to connect db", "err", err)
		os.Exit(1)
	}
	defer pool.Close()

	q := db.New(pool)

	passHash, err := bcrypt.GenerateFromPassword([]byte("password123"), bcrypt.DefaultCost)
	if err != nil {
		log.Error("failed hashing password", "err", err)
		os.Exit(1)
	}
	pinHash, err := bcrypt.GenerateFromPassword([]byte("123456"), bcrypt.DefaultCost)
	if err != nil {
		log.Error("failed hashing manager pin", "err", err)
		os.Exit(1)
	}

	var tenantID uuid.UUID
	if existingOutlet, err := q.GetOutletBySlug(ctx, "kedai-nusantara"); err == nil {
		tenantID = existingOutlet.TenantID
		ensureDevPrintInfra(ctx, q, existingOutlet.ID, "pa_dev_kedai_nusantara_001", "Mini PC Kasir Kemang", log)
		log.Info("demo outlet 'kedai-nusantara' already seeded; ensured print agent & printers")
	} else if !errors.Is(err, pgx.ErrNoRows) {
		log.Error("failed checking existing demo outlet", "err", err)
		os.Exit(1)
	} else {
		tenant, err := q.CreateTenant(ctx, db.CreateTenantParams{
			Name:               "Nusantara Kuliner Group",
			Slug:               "nusantara-kuliner",
			SubscriptionPlan:   "PRO",
			SubscriptionStatus: "ACTIVE",
			MaxOutlets:         10,
		})
		if err != nil {
			log.Error("failed creating tenant", "err", err)
			os.Exit(1)
		}
		tenantID = tenant.ID
		seedKedaiNusantara(ctx, q, cryptoHelper, tenantID, string(passHash), string(pinHash), log)
	}

	seedKopiSenja(ctx, q, cryptoHelper, tenantID, string(passHash), string(pinHash), log)
	seedSaungNusantara(ctx, q, cryptoHelper, tenantID, string(passHash), string(pinHash), log)
	seedPasarmayaFoodcourt(ctx, q, cryptoHelper, tenantID, string(passHash), string(pinHash), log)
	ensureDemoProductImages(ctx, pool, log)
	ensureDemoSuperadmin(ctx, q, string(passHash), string(pinHash), log)
	ensureDemoV12CommercialData(ctx, pool, q, string(passHash), log)
	ensureDemoV13CommercialProData(ctx, q, log)
	ensureDemoSaungProData(ctx, pool, q, string(passHash), log)
}

func ensureDemoSaungProData(ctx context.Context, pool *pgxpool.Pool, q *db.Queries, passHash string, log *slog.Logger) {
	saung, err := q.GetOutletBySlug(ctx, "saung-nusantara")
	if err != nil {
		return
	}

	// 1. Apply warm Terracotta editorial branding, PBJT 10%, WiFi & IG for Saung Nusantara.
	if saung.BrandPrimaryHex == "" || saung.BrandPrimaryHex == "#18181B" {
		if _, uErr := q.UpdateOutletBranding(ctx, db.UpdateOutletBrandingParams{
			OutletID:        saung.ID,
			BrandPrimaryHex: "#9A3412",
			LogoUrl:         "/images/menu/gurame-bakar.webp",
		}); uErr != nil {
			log.Warn("seed: failed updating saung branding", "err", uErr)
		}
	}
	if sRow, sErr := q.GetOutletSettings(ctx, saung.ID); sErr == nil {
		if cfg, pErr := outlet.ParseSettingsConfig(sRow.Config); pErr == nil {
			changed := false
			if cfg.ThemePreset == "" || cfg.ThemePreset == "CLASSIC" {
				cfg.ThemePreset = "TERRACOTTA"
				changed = true
			}
			if cfg.TaxLabel == "" || cfg.TaxLabel == "PB1" {
				cfg.TaxLabel = "PBJT 10%"
				changed = true
			}
			if cfg.InstagramHandle == "" {
				cfg.InstagramHandle = "@saungnusantara.id"
				changed = true
			}
			if cfg.WifiSSID == "" {
				cfg.WifiSSID = "SaungNusantara_Guest"
				cfg.WifiPassword = "makanenak2026"
				changed = true
			}
			if changed {
				if raw, mErr := json.Marshal(cfg); mErr == nil {
					if _, uErr := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
						OutletID: saung.ID,
						Config:   raw,
					}); uErr != nil {
						log.Warn("seed: failed updating saung settings", "err", uErr)
					}
				}
			}
		}
	}

	// 2. Organize Saung zones (SAUNG KOLAM, LESEHAN TAMAN, PENDOPO VIP) for realistic floor operations.
	if _, err := pool.Exec(
		ctx,
		`UPDATE dining_tables SET area = 'SAUNG KOLAM', capacity = 6 WHERE outlet_id = $1 AND code IN ('S-01', 'S-02', 'S-03') AND area = 'SAUNG'`,
		saung.ID,
	); err != nil {
		log.Warn("seed: failed updating saung kolam area", "err", err)
	}
	if _, err := pool.Exec(
		ctx,
		`UPDATE dining_tables SET area = 'LESEHAN TAMAN', capacity = 8 WHERE outlet_id = $1 AND code IN ('S-04', 'S-05', 'S-06') AND area = 'SAUNG'`,
		saung.ID,
	); err != nil {
		log.Warn("seed: failed updating lesehan taman area", "err", err)
	}

	existingTables, err := q.ListDiningTablesByOutlet(ctx, saung.ID)
	if err == nil {
		hasCode := make(map[string]bool, len(existingTables))
		for _, t := range existingTables {
			hasCode[t.Code] = true
		}
		vipSeeds := []db.CreateDiningTableParams{
			{OutletID: saung.ID, Code: "VIP-01", Label: "Pendopo VIP 01", Area: "PENDOPO VIP", Capacity: 14, StaticQrToken: "qr-saung-vip01"},
			{OutletID: saung.ID, Code: "VIP-02", Label: "Pendopo VIP 02", Area: "PENDOPO VIP", Capacity: 20, StaticQrToken: "qr-saung-vip02"},
		}
		for _, vt := range vipSeeds {
			if !hasCode[vt.Code] {
				if _, cErr := q.CreateDiningTable(ctx, vt); cErr != nil {
					log.Warn("seed: failed creating VIP pendopo", "code", vt.Code, "err", cErr)
				}
			}
		}
	}

	// 3. Seed dedicated Waiter / Pramusaji account for Saung Nusantara (/waiter portal demo).
	const waiterEmail = "pramusaji@saungnusantara.id"
	if _, wErr := q.GetUserByEmail(ctx, waiterEmail); errors.Is(wErr, pgx.ErrNoRows) {
		tid := saung.TenantID
		oid := saung.ID
		if _, cErr := q.CreateUser(ctx, db.CreateUserParams{
			TenantID:     &tid,
			OutletID:     &oid,
			FullName:     "Asep Pramusaji Saung",
			Email:        waiterEmail,
			PasswordHash: passHash,
			Role:         "waiter",
		}); cErr != nil {
			log.Warn("seed: failed creating saung waiter user", "err", cErr)
		} else {
			log.Info("seed: created demo saung waiter user", "email", waiterEmail)
		}
	}

	// 4. Upgrade Gurame Bakar Madu (SNG-01) to live-weighted PER_100G pricing & ensure Udang Galah (SNG-08).
	if _, uErr := pool.Exec(
		ctx,
		`UPDATE products
		 SET name = 'Gurame Bakar Madu (Timbangan)',
		     description = 'Ikan gurame hidup dari kolam, dibakar oles madu kecap & lalapan. Harga per ons (100g), ditimbang aktual sebelum pelunasan.',
		     price_idr = 18000,
		     cost_idr = 8500,
		     pricing_unit = 'PER_100G',
		     default_weight_grams = 600,
		     min_weight_grams = 400,
		     weight_step_grams = 50,
		     updated_at = NOW()
		 WHERE outlet_id = $1 AND sku = 'SNG-01' AND pricing_unit = 'PORTION'`,
		saung.ID,
	); uErr != nil {
		log.Warn("seed: failed upgrading SNG-01 to PER_100G", "err", uErr)
	}

	existingProducts, pErr := q.ListProductsByOutlet(ctx, saung.ID)
	if pErr == nil {
		hasUdang := false
		for _, p := range existingProducts {
			if p.Sku == "SNG-08" {
				hasUdang = true
				break
			}
		}
		if !hasUdang {
			cats, cErr := q.ListCategoriesByOutlet(ctx, saung.ID)
			stations, stErr := q.ListKitchenStationsByOutlet(ctx, saung.ID)
			if cErr == nil && len(cats) > 0 {
				var grillStationID *uuid.UUID
				if stErr == nil {
					for _, st := range stations {
						if st.Code == "GRILL" {
							id := st.ID
							grillStationID = &id
							break
						}
					}
				}
				createdUdang, crErr := q.CreateProduct(ctx, db.CreateProductParams{
					OutletID:            saung.ID,
					CategoryID:          cats[0].ID,
					StationID:           grillStationID,
					Sku:                 "SNG-08",
					Name:                "Udang Galah Bakar Jimbaran (Timbangan)",
					Description:         "Udang galah segar ukuran jumbo dibakar bumbu rempah Jimbaran. Harga per 100g (ons).",
					ImageWebpUrl:        "/images/menu/sate-grill.webp",
					PriceIdr:            28000,
					CostIdr:             13500,
					TrackStock:          true,
					DailyStock:          18,
					IsAvailable:         true,
					IsUpsellRecommended: true,
					SortOrder:           2,
					PricingUnit:         "PER_100G",
					DefaultWeightGrams:  300,
					MinWeightGrams:      200,
					WeightStepGrams:     50,
				})
				if crErr != nil {
					log.Warn("seed: failed creating SNG-08 udang galah", "err", crErr)
				} else if mgList, mErr := q.ListModifierGroupsByOutlet(ctx, saung.ID); mErr == nil && len(mgList) > 0 {
					if aErr := q.AttachModifierGroupToProduct(ctx, db.AttachModifierGroupToProductParams{
						ProductID:       createdUdang.ID,
						ModifierGroupID: mgList[0].ID,
						SortOrder:       1,
					}); aErr != nil {
						log.Warn("seed: failed attaching sambal to SNG-08", "err", aErr)
					}
				}
			}
		}
	}
}

func ensureDemoV13CommercialProData(ctx context.Context, q *db.Queries, log *slog.Logger) {
	kopi, err := q.GetOutletBySlug(ctx, "kopi-senja")
	if err != nil {
		return
	}
	if sRow, sErr := q.GetOutletSettings(ctx, kopi.ID); sErr == nil {
		if cfg, pErr := outlet.ParseSettingsConfig(sRow.Config); pErr == nil {
			changed := false
			if cfg.InstagramHandle == "" {
				cfg.InstagramHandle = "@kopisenja.roastery"
				changed = true
			}
			if cfg.WifiSSID == "" {
				cfg.WifiSSID = "KopiSenja_Guest"
				cfg.WifiPassword = "ngopidulu2026"
				changed = true
			}
			if cfg.ThemePreset == "" || cfg.ThemePreset == "CLASSIC" {
				cfg.ThemePreset = "ESPRESSO"
				changed = true
			}
			if cfg.TaxLabel == "" || cfg.TaxLabel == "PB1" {
				cfg.TaxLabel = "PBJT 10%"
				changed = true
			}
			if !cfg.StampCard.Enabled {
				cfg.StampCard = outlet.StampCardConfig{
					Enabled:      true,
					TargetStamps: 10,
					RewardText:   "Gratis 1 Signature Coffee",
				}
				changed = true
			}
			if changed {
				if raw, mErr := json.Marshal(cfg); mErr == nil {
					if _, uErr := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
						OutletID: kopi.ID,
						Config:   raw,
					}); uErr != nil {
						log.Warn("seed: failed updating kopi-senja v1.3 branding", "err", uErr)
					}
				}
			}
		}
	}

	// Seed Happy Hour auto-apply voucher on kopi-senja (14:00 - 17:00 WIB)
	if _, vErr := q.GetVoucherByCodeAndOutlet(ctx, db.GetVoucherByCodeAndOutletParams{
		OutletID: kopi.ID,
		Code:     "HAPPYCAFE15",
	}); errors.Is(vErr, pgx.ErrNoRows) {
		if _, cErr := q.CreateVoucher(ctx, db.CreateVoucherParams{
			OutletID:       kopi.ID,
			Code:           "HAPPYCAFE15",
			Name:           "Happy Hour Sore 15% (Auto-Apply)",
			DiscountType:   "PERCENT",
			DiscountValue:  1500,
			MaxDiscountIdr: 12000,
			MinOrderIdr:    25000,
			UsageLimit:     500,
			IsActive:       true,
			AutoApply:      true,
			HappyHourStart: "14:00",
			HappyHourEnd:   "17:00",
		}); cErr != nil {
			log.Warn("seed: failed creating HAPPYCAFE15", "err", cErr)
		}
	}

	// Seed demo TSPL Cup Sticker printer (50mm) on kopi-senja Barista station
	if printers, pErr := q.ListPrintersByOutlet(ctx, kopi.ID); pErr == nil {
		hasCup := false
		for _, pr := range printers {
			if pr.Role == "CUP_STICKER" {
				hasCup = true
				break
			}
		}
		if !hasCup {
			var agentID *uuid.UUID
			if agents, aErr := q.ListPrintAgentsByOutlet(ctx, kopi.ID); aErr == nil && len(agents) > 0 {
				id := agents[0].ID
				agentID = &id
			}
			var baristaStationID *uuid.UUID
			if stations, stErr := q.ListKitchenStationsByOutlet(ctx, kopi.ID); stErr == nil {
				for _, st := range stations {
					if st.Code == "BARISTA" {
						id := st.ID
						baristaStationID = &id
						break
					}
				}
			}
			if _, cErr := q.CreatePrinter(ctx, db.CreatePrinterParams{
				OutletID:         kopi.ID,
				PrintAgentID:     agentID,
				StationID:        baristaStationID,
				Name:             "Label Gelas Barista (TSPL 50x30mm)",
				Role:             "CUP_STICKER",
				ConnectionType:   "TCP_LAN",
				ConnectionTarget: "192.168.1.60:9100",
				PaperWidthMm:     50,
				Copies:           1,
			}); cErr != nil {
				log.Warn("seed: failed creating cup sticker printer", "err", cErr)
			}
		}
	}
}

func ensureDemoV12CommercialData(ctx context.Context, pool *pgxpool.Pool, q *db.Queries, passHash string, log *slog.Logger) {
	// 1. Backfill realistic COGS/HPP (~45% of price_idr) on demo products where cost_idr = 0.
	if _, err := pool.Exec(ctx, `UPDATE products SET cost_idr = ((price_idr * 45) / 100), updated_at = NOW() WHERE cost_idr = 0 AND price_idr > 0`); err != nil {
		log.Warn("seed: failed backfilling demo product cost_idr", "err", err)
	}

	// 2. Ensure sample promo vouchers on all 4 demo outlets.
	for _, slug := range []string{"kedai-nusantara", "kopi-senja", "saung-nusantara", "pasarmaya-foodcourt"} {
		o, err := q.GetOutletBySlug(ctx, slug)
		if err != nil {
			continue
		}
		for _, v := range []db.CreateVoucherParams{
			{
				OutletID:       o.ID,
				Code:           "HEMAT10",
				Name:           "Diskon 10% (Maks Rp15.000)",
				DiscountType:   "PERCENT",
				DiscountValue:  1000,
				MaxDiscountIdr: 15000,
				MinOrderIdr:    20000,
				UsageLimit:     500,
				IsActive:       true,
			},
			{
				OutletID:       o.ID,
				Code:           "POTONG5K",
				Name:           "Potongan Langsung Rp5.000",
				DiscountType:   "FIXED_IDR",
				DiscountValue:  5000,
				MaxDiscountIdr: 5000,
				MinOrderIdr:    25000,
				UsageLimit:     500,
				IsActive:       true,
			},
		} {
			if _, vErr := q.GetVoucherByCodeAndOutlet(ctx, db.GetVoucherByCodeAndOutletParams{
				OutletID: o.ID,
				Code:     v.Code,
			}); errors.Is(vErr, pgx.ErrNoRows) {
				if _, cErr := q.CreateVoucher(ctx, v); cErr != nil {
					log.Warn("seed: failed creating demo voucher", "slug", slug, "code", v.Code, "err", cErr)
				}
			}
		}
	}

	// 3. Ensure dedicated demo Food Court Vendor account for Bakmi Tiong Sim 1978.
	const vendorEmail = "vendor-bakmi@kedainusantara.id"
	if _, err := q.GetUserByEmail(ctx, vendorEmail); errors.Is(err, pgx.ErrNoRows) {
		if fcOutlet, oErr := q.GetOutletBySlug(ctx, "pasarmaya-foodcourt"); oErr == nil {
			if vendors, vErr := q.ListActiveFoodcourtVendorsByOutlet(ctx, fcOutlet.ID); vErr == nil && len(vendors) > 0 {
				vid := vendors[0].ID
				tid := fcOutlet.TenantID
				oid := fcOutlet.ID
				if _, cErr := q.CreateUser(ctx, db.CreateUserParams{
					TenantID:     &tid,
					OutletID:     &oid,
					VendorID:     &vid,
					FullName:     "Pemilik Booth Bakmi Tiong Sim",
					Email:        vendorEmail,
					PasswordHash: passHash,
					Role:         "vendor",
				}); cErr != nil {
					log.Warn("seed: failed creating demo vendor user", "err", cErr)
				} else {
					log.Info("seed: created demo foodcourt vendor user", "email", vendorEmail, "vendor", vendors[0].Name)
				}
			}
		}
	}
}

func ensureDemoSuperadmin(ctx context.Context, q *db.Queries, passHash, pinHash string, log *slog.Logger) {
	const email = "superadmin@kedainusantara.id"
	if _, err := q.GetUserByEmail(ctx, email); err == nil {
		return
	}
	if _, err := q.CreateUser(ctx, db.CreateUserParams{
		FullName:       "Platform Superadmin",
		Email:          email,
		PasswordHash:   passHash,
		Role:           "superadmin",
		ManagerPinHash: pgtype.Text{String: pinHash, Valid: true},
	}); err != nil {
		log.Warn("seed: failed ensuring demo superadmin", "err", err)
		return
	}
	log.Info("seed: created demo superadmin account", "email", email)
}

func ensureDemoProductImages(ctx context.Context, pool *pgxpool.Pool, log *slog.Logger) {
	skuImages := map[string]string{
		"MIE-01": "/images/menu/mie-pedas.webp",
		"MIE-02": "/images/menu/mie-pedas.webp",
		"DIM-01": "/images/menu/dimsum-crispy.webp",
		"DIM-02": "/images/menu/dimsum-crispy.webp",
		"DIM-03": "/images/menu/dimsum-crispy.webp",
		"DRK-01": "/images/menu/es-buah-segar.webp",
		"DRK-02": "/images/menu/es-teh-tarik.webp",
		"DRK-03": "/images/menu/es-buah-segar.webp",
		"KOP-01": "/images/menu/kopi-gula-aren.webp",
		"KOP-02": "/images/menu/matcha-latte.webp",
		"KOP-03": "/images/menu/kopi-gula-aren.webp",
		"PST-01": "/images/menu/croissant-pastry.webp",
		"PST-02": "/images/menu/croissant-pastry.webp",
		"SNG-01": "/images/menu/gurame-bakar.webp",
		"SNG-02": "/images/menu/ayam-kremes.webp",
		"SNG-03": "/images/menu/sate-grill.webp",
		"SNG-04": "/images/menu/gurame-bakar.webp",
		"SNG-05": "/images/menu/gurame-bakar.webp",
		"SNG-06": "/images/menu/es-buah-segar.webp",
		"SNG-07": "/images/menu/es-teh-tarik.webp",
		"FC-B01": "/images/menu/bakmi-komplit.webp",
		"FC-B02": "/images/menu/bakmi-komplit.webp",
		"FC-S01": "/images/menu/sate-grill.webp",
		"FC-S02": "/images/menu/sate-grill.webp",
		"FC-M01": "/images/menu/es-teh-tarik.webp",
		"FC-M02": "/images/menu/kopi-gula-aren.webp",
	}

	var updatedCount int64
	for sku, imgURL := range skuImages {
		tag, err := pool.Exec(
			ctx,
			`UPDATE products SET image_webp_url = $1, updated_at = NOW() WHERE sku = $2 AND (image_webp_url IS NULL OR image_webp_url = '')`,
			imgURL,
			sku,
		)
		if err != nil {
			log.Warn("seed: failed backfilling product image", "sku", sku, "err", err)
			continue
		}
		updatedCount += tag.RowsAffected()
	}
	if updatedCount > 0 {
		log.Info("seed: populated demo product images", "updated_rows", updatedCount)
	}
}

func seedKedaiNusantara(
	ctx context.Context,
	q *db.Queries,
	cryptoHelper *config.Crypto,
	tenantID uuid.UUID,
	passHash, pinHash string,
	log *slog.Logger,
) {
	o, err := q.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID:        tenantID,
		Name:            "Kedai Mie Nusantara — Kemang",
		Slug:            "kedai-nusantara",
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Kemang Raya No. 88, Jakarta Selatan",
		Phone:           "6281200008899",
		BrandPrimaryHex: "#18181B",
		LogoUrl:         "",
	})
	if err != nil {
		log.Error("failed creating outlet", "err", err)
		os.Exit(1)
	}

	settingsRaw, err := json.Marshal(outlet.DefaultQSRConfig())
	if err != nil {
		log.Error("failed marshaling default settings", "err", err)
		os.Exit(1)
	}
	if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: o.ID,
		Config:   settingsRaw,
	}); err != nil {
		log.Error("failed upserting outlet settings", "err", err)
		os.Exit(1)
	}

	// Configure a simulator Midtrans key for local development & webhook verification testing.
	encSimKey, err := cryptoHelper.Encrypt("SIM-Midtrans-Dev-Server-Key-001")
	if err != nil {
		log.Error("failed encrypting simulator key", "err", err)
		os.Exit(1)
	}
	if _, err := q.UpsertOutletPaymentConfig(ctx, db.UpsertOutletPaymentConfigParams{
		OutletID:           o.ID,
		Provider:           "MIDTRANS",
		IsProduction:       false,
		IsActive:           true,
		EncryptedServerKey: encSimKey,
		QrisAcquirer:       "gopay",
	}); err != nil {
		log.Error("failed upserting payment config", "err", err)
		os.Exit(1)
	}

	// Kitchen stations
	stDapur, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, Name: "Dapur Utama (Mie)", Code: "NOODLE", SortOrder: 1,
	})
	if err != nil {
		log.Error("failed creating station dapur", "err", err)
		os.Exit(1)
	}
	stDimsum, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, Name: "Stasiun Dimsum & Gorengan", Code: "DIMSUM", SortOrder: 2,
	})
	if err != nil {
		log.Error("failed creating station dimsum", "err", err)
		os.Exit(1)
	}
	stBar, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, Name: "Bar Minuman", Code: "BAR", SortOrder: 3,
	})
	if err != nil {
		log.Error("failed creating station bar", "err", err)
		os.Exit(1)
	}

	// Dining tables M-01 .. M-05
	for i := 1; i <= 5; i++ {
		code := fmt.Sprintf("M-%02d", i)
		if _, err := q.CreateDiningTable(ctx, db.CreateDiningTableParams{
			OutletID:      o.ID,
			Code:          code,
			Label:         fmt.Sprintf("Meja %s", code),
			Area:          "INDOOR",
			Capacity:      4,
			StaticQrToken: fmt.Sprintf("qr-kedai-m%02d", i),
		}); err != nil {
			log.Error("failed creating dining table", "code", code, "err", err)
			os.Exit(1)
		}
	}

	staffSeeds := []db.CreateUserParams{
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Budi Owner", Email: "owner@kedainusantara.id", PasswordHash: passHash, Role: "owner"},
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Sari Manager", Email: "manager@kedainusantara.id", PasswordHash: passHash, Role: "manager", ManagerPinHash: pgtype.Text{String: pinHash, Valid: true}},
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Raka Kasir", Email: "kasir@kedainusantara.id", PasswordHash: passHash, Role: "cashier"},
		{TenantID: &tenantID, OutletID: &o.ID, AssignedStationID: &stDapur.ID, FullName: "Chef Andi", Email: "dapur@kedainusantara.id", PasswordHash: passHash, Role: "kitchen"},
	}
	for _, u := range staffSeeds {
		if _, err := q.CreateUser(ctx, u); err != nil {
			log.Error("failed creating seed user", "email", u.Email, "err", err)
			os.Exit(1)
		}
	}

	// Categories
	catMie, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, Name: "Mie Pedas Signature", SortOrder: 1})
	if err != nil {
		log.Error("failed creating category mie", "err", err)
		os.Exit(1)
	}
	catDimsum, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, Name: "Dimsum & Pendamping", SortOrder: 2})
	if err != nil {
		log.Error("failed creating category dimsum", "err", err)
		os.Exit(1)
	}
	catMinum, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, Name: "Es & Minuman Segar", SortOrder: 3})
	if err != nil {
		log.Error("failed creating category minum", "err", err)
		os.Exit(1)
	}

	// Modifier groups
	mgPedas, err := q.CreateModifierGroup(ctx, db.CreateModifierGroupParams{
		OutletID: o.ID, Name: "Level Pedas", SelectionType: "SINGLE", MinSelect: 1, MaxSelect: 1, IsRequired: true, SortOrder: 1,
	})
	if err != nil {
		log.Error("failed creating modifier group pedas", "err", err)
		os.Exit(1)
	}
	for idx, opt := range []struct {
		name  string
		delta int64
	}{
		{"Level 0 (Tidak Pedas)", 0},
		{"Level 1 (Pedas Ringan)", 0},
		{"Level 3 (Pedas Nampol)", 1000},
		{"Level 6 (Ekstra Pedas)", 2000},
	} {
		if _, err := q.CreateModifier(ctx, db.CreateModifierParams{
			OutletID: o.ID, ModifierGroupID: mgPedas.ID, Name: opt.name, PriceDeltaIdr: opt.delta, IsAvailable: true, SortOrder: int32(idx + 1),
		}); err != nil {
			log.Error("failed creating modifier pedas", "err", err)
			os.Exit(1)
		}
	}

	mgTopping, err := q.CreateModifierGroup(ctx, db.CreateModifierGroupParams{
		OutletID: o.ID, Name: "Tambahan Topping", SelectionType: "MULTI", MinSelect: 0, MaxSelect: 3, IsRequired: false, SortOrder: 2,
	})
	if err != nil {
		log.Error("failed creating modifier group topping", "err", err)
		os.Exit(1)
	}
	for idx, opt := range []struct {
		name  string
		delta int64
	}{
		{"Ekstra Pangsit Goreng (2 pcs)", 4000},
		{"Taburan Ayam Cincang Extra", 5000},
		{"Keju Parut Melt", 4500},
	} {
		if _, err := q.CreateModifier(ctx, db.CreateModifierParams{
			OutletID: o.ID, ModifierGroupID: mgTopping.ID, Name: opt.name, PriceDeltaIdr: opt.delta, IsAvailable: true, SortOrder: int32(idx + 1),
		}); err != nil {
			log.Error("failed creating modifier topping", "err", err)
			os.Exit(1)
		}
	}

	mgEs, err := q.CreateModifierGroup(ctx, db.CreateModifierGroupParams{
		OutletID: o.ID, Name: "Takaran Es & Gula", SelectionType: "SINGLE", MinSelect: 1, MaxSelect: 1, IsRequired: true, SortOrder: 3,
	})
	if err != nil {
		log.Error("failed creating modifier group es", "err", err)
		os.Exit(1)
	}
	for idx, name := range []string{"Normal Ice, Normal Sugar", "Less Ice, Less Sugar", "No Ice, Normal Sugar"} {
		if _, err := q.CreateModifier(ctx, db.CreateModifierParams{
			OutletID: o.ID, ModifierGroupID: mgEs.ID, Name: name, PriceDeltaIdr: 0, IsAvailable: true, SortOrder: int32(idx + 1),
		}); err != nil {
			log.Error("failed creating modifier es", "err", err)
			os.Exit(1)
		}
	}

	// Products
	mieGuring, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID: o.ID, CategoryID: catMie.ID, StationID: &stDapur.ID, Sku: "MIE-01",
		Name: "Mie Hompimpa Gurih", Description: "Mie kenyal dengan minyak bawang gurih, taburan ayam cincang, dan 2 pangsit renyah.",
		PriceIdr: 14500, TrackStock: true, DailyStock: 50, IsAvailable: true, SortOrder: 1,
	})
	if err != nil {
		log.Error("failed creating product mie gurih", "err", err)
		os.Exit(1)
	}
	mieManis, err := q.CreateProduct(ctx, db.CreateProductParams{
		OutletID: o.ID, CategoryID: catMie.ID, StationID: &stDapur.ID, Sku: "MIE-02",
		Name: "Mie Gaco Manis Pedas", Description: "Perpaduan kecap manis karamel khas Nusantara dengan cabai segar ulek.",
		PriceIdr: 15500, TrackStock: true, DailyStock: 40, IsAvailable: true, SortOrder: 2,
	})
	if err != nil {
		log.Error("failed creating product mie manis", "err", err)
		os.Exit(1)
	}
	for _, pid := range []db.Product{mieGuring, mieManis} {
		if err := q.AttachModifierGroupToProduct(ctx, db.AttachModifierGroupToProductParams{
			ProductID: pid.ID, ModifierGroupID: mgPedas.ID, SortOrder: 1,
		}); err != nil {
			log.Error("failed attach pedas", "err", err)
			os.Exit(1)
		}
		if err := q.AttachModifierGroupToProduct(ctx, db.AttachModifierGroupToProductParams{
			ProductID: pid.ID, ModifierGroupID: mgTopping.ID, SortOrder: 2,
		}); err != nil {
			log.Error("failed attach topping", "err", err)
			os.Exit(1)
		}
	}

	dimsumSeeds := []db.CreateProductParams{
		{
			OutletID: o.ID, CategoryID: catDimsum.ID, StationID: &stDimsum.ID, Sku: "DIM-01",
			Name: "Udang Keju Lumer (3 pcs)", Description: "Bola udang renyah di luar dengan isian keju mozzarella meleleh.",
			PriceIdr: 13500, TrackStock: true, DailyStock: 35, IsAvailable: true, IsUpsellRecommended: true, SortOrder: 1,
		},
		{
			OutletID: o.ID, CategoryID: catDimsum.ID, StationID: &stDimsum.ID, Sku: "DIM-02",
			Name: "Siomay Ayam Kukus (3 pcs)", Description: "Siomay ayam lembut dengan saus sambal kacang pedas manis.",
			PriceIdr: 12000, TrackStock: true, DailyStock: 30, IsAvailable: true, IsUpsellRecommended: true, SortOrder: 2,
		},
		{
			OutletID: o.ID, CategoryID: catDimsum.ID, StationID: &stDimsum.ID, Sku: "DIM-03",
			Name: "Udang Rambutan Crispy (3 pcs)", Description: "Balutan kulit pangsit super garing dengan isian ayam udang gurih.",
			PriceIdr: 13000, TrackStock: true, DailyStock: 0, IsAvailable: false, SortOrder: 3,
		},
	}
	for _, p := range dimsumSeeds {
		if _, err := q.CreateProduct(ctx, p); err != nil {
			log.Error("failed creating dimsum product", "sku", p.Sku, "err", err)
			os.Exit(1)
		}
	}

	minumSeeds := []db.CreateProductParams{
		{
			OutletID: o.ID, CategoryID: catMinum.ID, StationID: &stBar.ID, Sku: "DRK-01",
			Name: "Es Gobak Sodor Buah", Description: "Minuman buah tropis segar dengan jelly kelapa dan sirup melon.",
			PriceIdr: 11500, TrackStock: false, DailyStock: 0, IsAvailable: true, IsUpsellRecommended: true, SortOrder: 1,
		},
		{
			OutletID: o.ID, CategoryID: catMinum.ID, StationID: &stBar.ID, Sku: "DRK-02",
			Name: "Es Teh Tarik Nusantara", Description: "Teh hitam pekat ditarik lembut bersama susu kental manis.",
			PriceIdr: 9500, TrackStock: false, DailyStock: 0, IsAvailable: true, SortOrder: 2,
		},
		{
			OutletID: o.ID, CategoryID: catMinum.ID, StationID: &stBar.ID, Sku: "DRK-03",
			Name: "Air Mineral Dingin 600ml", Description: "Air mineral kemasan dingin menyegarkan.",
			PriceIdr: 5000, TrackStock: false, DailyStock: 0, IsAvailable: true, SortOrder: 3,
		},
	}
	for _, p := range minumSeeds {
		created, err := q.CreateProduct(ctx, p)
		if err != nil {
			log.Error("failed creating drink product", "sku", p.Sku, "err", err)
			os.Exit(1)
		}
		if p.Sku != "DRK-03" {
			if err := q.AttachModifierGroupToProduct(ctx, db.AttachModifierGroupToProductParams{
				ProductID: created.ID, ModifierGroupID: mgEs.ID, SortOrder: 1,
			}); err != nil {
				log.Error("failed attach es modifier", "err", err)
				os.Exit(1)
			}
		}
	}

	ensureDevPrintInfra(ctx, q, o.ID, "pa_dev_kedai_nusantara_001", "Mini PC Kasir Kemang", log)

	log.Info("seed completed successfully",
		"outlet_slug", o.Slug,
		"outlet_id", o.ID.String(),
		"sample_qr_url", "/o/kedai-nusantara?table_token=qr-kedai-m01",
		"dev_print_agent_key", "pa_dev_kedai_nusantara_001",
	)
}

func seedKopiSenja(
	ctx context.Context,
	q *db.Queries,
	cryptoHelper *config.Crypto,
	tenantID uuid.UUID,
	passHash, pinHash string,
	log *slog.Logger,
) {
	if existing, err := q.GetOutletBySlug(ctx, "kopi-senja"); err == nil {
		ensureDevPrintInfra(ctx, q, existing.ID, "pa_dev_kopi_senja_001", "Mini PC Kasir Kopi Senja", log)
		log.Info("demo outlet 'kopi-senja' already seeded")
		return
	} else if !errors.Is(err, pgx.ErrNoRows) {
		log.Error("failed checking kopi-senja outlet", "err", err)
		os.Exit(1)
	}

	o, err := q.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID:        tenantID,
		Name:            "Kopi Senja Roastery — Senopati",
		Slug:            "kopi-senja",
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Senopati No. 42, Jakarta Selatan",
		Phone:           "6281200004242",
		BrandPrimaryHex: "#0F172A",
		LogoUrl:         "",
	})
	if err != nil {
		log.Error("failed creating kopi-senja outlet", "err", err)
		os.Exit(1)
	}

	cafeCfg := outlet.DefaultQSRConfig()
	cafeCfg.OperationMode = "CAFE_ORDER_AHEAD"
	cafeCfg.BillingMode = "PAY_FIRST"
	cafeCfg.TableSessionMode = "STATIC_QR"
	cafeCfg.AllowOrderAheadPickup = true
	cafeCfg.RequireCustomerWhatsApp = true
	cafeCfg.TaxPB1BPS = 1000
	cafeCfg.ServiceChargeBPS = 0
	cafeCfg.ReceiptFooterText = "Kumpulkan poin setiap transaksi — 1 poin per Rp1.000!"
	settingsRaw, err := json.Marshal(cafeCfg)
	if err != nil {
		log.Error("failed marshaling cafe settings", "err", err)
		os.Exit(1)
	}
	if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: o.ID,
		Config:   settingsRaw,
	}); err != nil {
		log.Error("failed upserting kopi-senja settings", "err", err)
		os.Exit(1)
	}

	encSimKey, err := cryptoHelper.Encrypt("SIM-Midtrans-Dev-Server-Key-KOPI")
	if err != nil {
		log.Error("failed encrypting kopi sim key", "err", err)
		os.Exit(1)
	}
	if _, err := q.UpsertOutletPaymentConfig(ctx, db.UpsertOutletPaymentConfigParams{
		OutletID:           o.ID,
		Provider:           "MIDTRANS",
		IsProduction:       false,
		IsActive:           true,
		EncryptedServerKey: encSimKey,
		QrisAcquirer:       "gopay",
	}); err != nil {
		log.Error("failed upserting kopi payment config", "err", err)
		os.Exit(1)
	}

	stBarista, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, Name: "Barista Espresso Bar", Code: "BARISTA", SortOrder: 1,
	})
	if err != nil {
		log.Error("failed creating barista station", "err", err)
		os.Exit(1)
	}
	stPastry, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, Name: "Pastry & Bakery", Code: "PASTRY", SortOrder: 2,
	})
	if err != nil {
		log.Error("failed creating pastry station", "err", err)
		os.Exit(1)
	}

	for i := 1; i <= 4; i++ {
		code := fmt.Sprintf("WFC-%02d", i)
		if _, err := q.CreateDiningTable(ctx, db.CreateDiningTableParams{
			OutletID:      o.ID,
			Code:          code,
			Label:         fmt.Sprintf("Meja %s", code),
			Area:          "WFC LOUNGE",
			Capacity:      2,
			StaticQrToken: fmt.Sprintf("qr-kopi-wfc%02d", i),
		}); err != nil {
			log.Error("failed creating kopi table", "err", err)
			os.Exit(1)
		}
	}

	staffSeeds := []db.CreateUserParams{
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Nadia Manager Kopi", Email: "manager-kopi@kedainusantara.id", PasswordHash: passHash, Role: "manager", ManagerPinHash: pgtype.Text{String: pinHash, Valid: true}},
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Dimas Kasir Kopi", Email: "kasir-kopi@kedainusantara.id", PasswordHash: passHash, Role: "cashier"},
		{TenantID: &tenantID, OutletID: &o.ID, AssignedStationID: &stBarista.ID, FullName: "Barista Reza", Email: "barista@kedainusantara.id", PasswordHash: passHash, Role: "kitchen"},
	}
	for _, u := range staffSeeds {
		if _, err := q.CreateUser(ctx, u); err != nil {
			log.Error("failed creating kopi staff", "email", u.Email, "err", err)
			os.Exit(1)
		}
	}

	catCoffee, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, Name: "Signature Coffee", SortOrder: 1})
	if err != nil {
		log.Error("failed creating coffee category", "err", err)
		os.Exit(1)
	}
	catPastry, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, Name: "Fresh Artisan Pastry", SortOrder: 2})
	if err != nil {
		log.Error("failed creating pastry category", "err", err)
		os.Exit(1)
	}

	mgMilk, err := q.CreateModifierGroup(ctx, db.CreateModifierGroupParams{
		OutletID: o.ID, Name: "Pilihan Susu", SelectionType: "SINGLE", MinSelect: 1, MaxSelect: 1, IsRequired: true, SortOrder: 1,
	})
	if err != nil {
		log.Error("failed creating milk modifier group", "err", err)
		os.Exit(1)
	}
	for idx, opt := range []struct {
		name  string
		delta int64
	}{
		{"Fresh Milk (Default)", 0},
		{"Oatside Oat Milk", 8000},
		{"Almond Milk", 9000},
	} {
		if _, err := q.CreateModifier(ctx, db.CreateModifierParams{
			OutletID: o.ID, ModifierGroupID: mgMilk.ID, Name: opt.name, PriceDeltaIdr: opt.delta, IsAvailable: true, SortOrder: int32(idx + 1),
		}); err != nil {
			log.Error("failed creating milk modifier", "err", err)
			os.Exit(1)
		}
	}

	mgSugar, err := q.CreateModifierGroup(ctx, db.CreateModifierGroupParams{
		OutletID: o.ID, Name: "Level Gula", SelectionType: "SINGLE", MinSelect: 1, MaxSelect: 1, IsRequired: true, SortOrder: 2,
	})
	if err != nil {
		log.Error("failed creating sugar modifier group", "err", err)
		os.Exit(1)
	}
	for idx, name := range []string{"Normal Sugar (100%)", "Less Sugar (50%)", "No Sugar (0%)"} {
		if _, err := q.CreateModifier(ctx, db.CreateModifierParams{
			OutletID: o.ID, ModifierGroupID: mgSugar.ID, Name: name, PriceDeltaIdr: 0, IsAvailable: true, SortOrder: int32(idx + 1),
		}); err != nil {
			log.Error("failed creating sugar modifier", "err", err)
			os.Exit(1)
		}
	}

	coffeeProducts := []db.CreateProductParams{
		{OutletID: o.ID, CategoryID: catCoffee.ID, StationID: &stBarista.ID, Sku: "KOP-01", Name: "Es Kopi Susu Gula Aren", Description: "Espresso house blend Arabica-Robusta dengan gula aren organik.", PriceIdr: 26000, TrackStock: false, IsAvailable: true, IsUpsellRecommended: true, SortOrder: 1},
		{OutletID: o.ID, CategoryID: catCoffee.ID, StationID: &stBarista.ID, Sku: "KOP-02", Name: "Iced Matcha Uji Latte", Description: "Ceremonial grade Kyoto matcha dikocok lembut dengan susu dingin.", PriceIdr: 34000, TrackStock: false, IsAvailable: true, SortOrder: 2},
		{OutletID: o.ID, CategoryID: catCoffee.ID, StationID: &stBarista.ID, Sku: "KOP-03", Name: "Cold Brew Citrus Tonic", Description: "Cold brew 18 jam dengan perasan jeruk Bali dan tonic sparkling.", PriceIdr: 32000, TrackStock: false, IsAvailable: true, SortOrder: 3},
	}
	for _, p := range coffeeProducts {
		created, err := q.CreateProduct(ctx, p)
		if err != nil {
			log.Error("failed creating coffee product", "err", err)
			os.Exit(1)
		}
		if p.Sku != "KOP-03" {
			if err := q.AttachModifierGroupToProduct(ctx, db.AttachModifierGroupToProductParams{
				ProductID: created.ID, ModifierGroupID: mgMilk.ID, SortOrder: 1,
			}); err != nil {
				log.Error("failed attach milk", "err", err)
				os.Exit(1)
			}
		}
		if err := q.AttachModifierGroupToProduct(ctx, db.AttachModifierGroupToProductParams{
			ProductID: created.ID, ModifierGroupID: mgSugar.ID, SortOrder: 2,
		}); err != nil {
			log.Error("failed attach sugar", "err", err)
			os.Exit(1)
		}
	}

	pastryProducts := []db.CreateProductParams{
		{OutletID: o.ID, CategoryID: catPastry.ID, StationID: &stPastry.ID, Sku: "PST-01", Name: "French Butter Croissant", Description: "Dipanggang tiap pagi dengan mentega AOP Normandy yang renyah.", PriceIdr: 28000, TrackStock: true, DailyStock: 25, IsAvailable: true, IsUpsellRecommended: true, SortOrder: 1},
		{OutletID: o.ID, CategoryID: catPastry.ID, StationID: &stPastry.ID, Sku: "PST-02", Name: "Pain au Chocolat", Description: "Croissant berlapis dengan dark chocolate batons 70%.", PriceIdr: 31000, TrackStock: true, DailyStock: 20, IsAvailable: true, SortOrder: 2},
	}
	for _, p := range pastryProducts {
		if _, err := q.CreateProduct(ctx, p); err != nil {
			log.Error("failed creating pastry product", "err", err)
			os.Exit(1)
		}
	}

	ensureDevPrintInfra(ctx, q, o.ID, "pa_dev_kopi_senja_001", "Mini PC Kasir Kopi Senja", log)
	log.Info("seed completed for CAFE_ORDER_AHEAD outlet", "outlet_slug", o.Slug, "outlet_id", o.ID.String())
}

func seedSaungNusantara(
	ctx context.Context,
	q *db.Queries,
	cryptoHelper *config.Crypto,
	tenantID uuid.UUID,
	passHash, pinHash string,
	log *slog.Logger,
) {
	if existing, err := q.GetOutletBySlug(ctx, "saung-nusantara"); err == nil {
		ensureDevPrintInfra(ctx, q, existing.ID, "pa_dev_saung_nusantara_001", "Mini PC Kasir Saung", log)
		log.Info("demo outlet 'saung-nusantara' already seeded")
		return
	} else if !errors.Is(err, pgx.ErrNoRows) {
		log.Error("failed checking saung-nusantara outlet", "err", err)
		os.Exit(1)
	}

	o, err := q.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID:        tenantID,
		Name:            "Saung Nusantara — Resto Keluarga",
		Slug:            "saung-nusantara",
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Raya Bogor KM 28, Cibubur",
		Phone:           "6281200009900",
		BrandPrimaryHex: "#18181B",
		LogoUrl:         "",
	})
	if err != nil {
		log.Error("failed creating saung-nusantara outlet", "err", err)
		os.Exit(1)
	}

	restoCfg := outlet.DefaultQSRConfig()
	restoCfg.OperationMode = "RESTO_OPEN_BILL"
	restoCfg.BillingMode = "OPEN_BILL"
	restoCfg.TableSessionMode = "DYNAMIC_SESSION_QR"
	restoCfg.AllowOrderAheadPickup = false
	restoCfg.RequireCustomerWhatsApp = false
	restoCfg.TaxPB1BPS = 1000
	restoCfg.ServiceChargeBPS = 500
	restoCfg.ReceiptFooterText = "Terima kasih telah bersantap di Saung Nusantara!"
	settingsRaw, err := json.Marshal(restoCfg)
	if err != nil {
		log.Error("failed marshaling resto settings", "err", err)
		os.Exit(1)
	}
	if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: o.ID,
		Config:   settingsRaw,
	}); err != nil {
		log.Error("failed upserting saung settings", "err", err)
		os.Exit(1)
	}

	encSimKey, err := cryptoHelper.Encrypt("SIM-Midtrans-Dev-Server-Key-SAUNG")
	if err != nil {
		log.Error("failed encrypting saung sim key", "err", err)
		os.Exit(1)
	}
	if _, err := q.UpsertOutletPaymentConfig(ctx, db.UpsertOutletPaymentConfigParams{
		OutletID:           o.ID,
		Provider:           "MIDTRANS",
		IsProduction:       false,
		IsActive:           true,
		EncryptedServerKey: encSimKey,
		QrisAcquirer:       "gopay",
	}); err != nil {
		log.Error("failed upserting saung payment config", "err", err)
		os.Exit(1)
	}

	stGrill, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, Name: "Dapur Bakar & Goreng", Code: "GRILL", SortOrder: 1,
	})
	if err != nil {
		log.Error("failed creating grill station", "err", err)
		os.Exit(1)
	}
	stBar, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, Name: "Bar Nusantara", Code: "BAR", SortOrder: 2,
	})
	if err != nil {
		log.Error("failed creating saung bar station", "err", err)
		os.Exit(1)
	}

	for i := 1; i <= 6; i++ {
		code := fmt.Sprintf("S-%02d", i)
		if _, err := q.CreateDiningTable(ctx, db.CreateDiningTableParams{
			OutletID:      o.ID,
			Code:          code,
			Label:         fmt.Sprintf("Saung %s", code),
			Area:          "SAUNG",
			Capacity:      6,
			StaticQrToken: fmt.Sprintf("qr-saung-s%02d", i),
		}); err != nil {
			log.Error("failed creating saung table", "err", err)
			os.Exit(1)
		}
	}

	staffSeeds := []db.CreateUserParams{
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Hendra Manager Saung", Email: "manager-saung@kedainusantara.id", PasswordHash: passHash, Role: "manager", ManagerPinHash: pgtype.Text{String: pinHash, Valid: true}},
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Lina Kasir Saung", Email: "kasir-saung@kedainusantara.id", PasswordHash: passHash, Role: "cashier"},
		{TenantID: &tenantID, OutletID: &o.ID, AssignedStationID: &stGrill.ID, FullName: "Chef Dedi Bakar", Email: "dapur-saung@kedainusantara.id", PasswordHash: passHash, Role: "kitchen"},
	}
	for _, u := range staffSeeds {
		if _, err := q.CreateUser(ctx, u); err != nil {
			log.Error("failed creating saung staff", "email", u.Email, "err", err)
			os.Exit(1)
		}
	}

	catLauk, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, Name: "Lauk Bakar & Keluarga", SortOrder: 1})
	if err != nil {
		log.Error("failed creating lauk category", "err", err)
		os.Exit(1)
	}
	catSayur, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, Name: "Sayur & Nasi", SortOrder: 2})
	if err != nil {
		log.Error("failed creating sayur category", "err", err)
		os.Exit(1)
	}
	catMinum, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, Name: "Minuman Tradisional", SortOrder: 3})
	if err != nil {
		log.Error("failed creating saung drink category", "err", err)
		os.Exit(1)
	}

	mgSambal, err := q.CreateModifierGroup(ctx, db.CreateModifierGroupParams{
		OutletID: o.ID, Name: "Pilihan Sambal", SelectionType: "SINGLE", MinSelect: 1, MaxSelect: 1, IsRequired: true, SortOrder: 1,
	})
	if err != nil {
		log.Error("failed creating sambal group", "err", err)
		os.Exit(1)
	}
	for idx, name := range []string{"Sambal Terasi Dadak", "Sambal Matah Bali", "Sambal Kecap Rawit"} {
		if _, err := q.CreateModifier(ctx, db.CreateModifierParams{
			OutletID: o.ID, ModifierGroupID: mgSambal.ID, Name: name, PriceDeltaIdr: 0, IsAvailable: true, SortOrder: int32(idx + 1),
		}); err != nil {
			log.Error("failed creating sambal modifier", "err", err)
			os.Exit(1)
		}
	}

	laukSeeds := []db.CreateProductParams{
		{OutletID: o.ID, CategoryID: catLauk.ID, StationID: &stGrill.ID, Sku: "SNG-01", Name: "Gurame Bakar Madu (1 Ekor)", Description: "Ikan gurame segar dibakar oles madu kecap, disajikan dengan lalapan.", PriceIdr: 95000, TrackStock: true, DailyStock: 20, IsAvailable: true, SortOrder: 1},
		{OutletID: o.ID, CategoryID: catLauk.ID, StationID: &stGrill.ID, Sku: "SNG-02", Name: "Ayam Kampung Goreng Kremes", Description: "Ayam kampung ungkep rempah goreng renyah dengan kremesan gurih.", PriceIdr: 42000, TrackStock: true, DailyStock: 30, IsAvailable: true, SortOrder: 2},
		{OutletID: o.ID, CategoryID: catLauk.ID, StationID: &stGrill.ID, Sku: "SNG-03", Name: "Sate Maranggi Sapi (10 Tusuk)", Description: "Daging sapi has dalam marinasi ketumbar manis dibakar arang.", PriceIdr: 65000, TrackStock: true, DailyStock: 25, IsAvailable: true, SortOrder: 3},
	}
	for _, p := range laukSeeds {
		created, err := q.CreateProduct(ctx, p)
		if err != nil {
			log.Error("failed creating lauk", "err", err)
			os.Exit(1)
		}
		if err := q.AttachModifierGroupToProduct(ctx, db.AttachModifierGroupToProductParams{
			ProductID: created.ID, ModifierGroupID: mgSambal.ID, SortOrder: 1,
		}); err != nil {
			log.Error("failed attach sambal", "err", err)
			os.Exit(1)
		}
	}

	sideSeeds := []db.CreateProductParams{
		{OutletID: o.ID, CategoryID: catSayur.ID, StationID: &stGrill.ID, Sku: "SNG-04", Name: "Nasi Liwet Kastrol (4 Porsi)", Description: "Nasi liwet teri medan harum daun salam dalam kastrol hangat.", PriceIdr: 48000, TrackStock: false, IsAvailable: true, SortOrder: 1},
		{OutletID: o.ID, CategoryID: catSayur.ID, StationID: &stGrill.ID, Sku: "SNG-05", Name: "Sayur Asem Sunda", Description: "Kuah asam segar dengan jagung manis, melinjo, dan kacang tanah.", PriceIdr: 22000, TrackStock: false, IsAvailable: true, SortOrder: 2},
		{OutletID: o.ID, CategoryID: catMinum.ID, StationID: &stBar.ID, Sku: "SNG-06", Name: "Es Kelapa Jeruk Muda", Description: "Air dan daging kelapa muda segar dengan perasan jeruk peras.", PriceIdr: 24000, TrackStock: false, IsAvailable: true, IsUpsellRecommended: true, SortOrder: 1},
		{OutletID: o.ID, CategoryID: catMinum.ID, StationID: &stBar.ID, Sku: "SNG-07", Name: "Es Cendol Dawet Gula Aren", Description: "Cendol pandan lembut dengan santan segar dan gula aren asli.", PriceIdr: 19000, TrackStock: false, IsAvailable: true, SortOrder: 2},
	}
	for _, p := range sideSeeds {
		if _, err := q.CreateProduct(ctx, p); err != nil {
			log.Error("failed creating saung side/drink", "err", err)
			os.Exit(1)
		}
	}

	ensureDevPrintInfra(ctx, q, o.ID, "pa_dev_saung_nusantara_001", "Mini PC Kasir Saung", log)
	log.Info("seed completed for RESTO_OPEN_BILL outlet", "outlet_slug", o.Slug, "outlet_id", o.ID.String())
}

func seedPasarmayaFoodcourt(
	ctx context.Context,
	q *db.Queries,
	cryptoHelper *config.Crypto,
	tenantID uuid.UUID,
	passHash, pinHash string,
	log *slog.Logger,
) {
	if existing, err := q.GetOutletBySlug(ctx, "pasarmaya-foodcourt"); err == nil {
		ensureDevPrintInfra(ctx, q, existing.ID, "pa_dev_pasarmaya_fc_001", "Mini PC Kasir Pasarmaya", log)
		log.Info("demo outlet 'pasarmaya-foodcourt' already seeded")
		return
	} else if !errors.Is(err, pgx.ErrNoRows) {
		log.Error("failed checking pasarmaya-foodcourt outlet", "err", err)
		os.Exit(1)
	}

	o, err := q.CreateOutlet(ctx, db.CreateOutletParams{
		TenantID:        tenantID,
		Name:            "Pasarmaya Food Court — Sudirman",
		Slug:            "pasarmaya-foodcourt",
		Timezone:        "Asia/Jakarta",
		Address:         "Jl. Jend. Sudirman Kav. 52, Jakarta Pusat",
		Phone:           "6281200005252",
		BrandPrimaryHex: "#18181B",
		LogoUrl:         "",
	})
	if err != nil {
		log.Error("failed creating pasarmaya-foodcourt outlet", "err", err)
		os.Exit(1)
	}

	fcCfg := outlet.DefaultQSRConfig()
	fcCfg.OperationMode = "FOODCOURT_MULTI_TENANT"
	fcCfg.BillingMode = "PAY_FIRST"
	fcCfg.TableSessionMode = "STATIC_QR"
	fcCfg.AllowOrderAheadPickup = true
	fcCfg.RequireCustomerWhatsApp = false
	fcCfg.TaxPB1BPS = 1000
	fcCfg.ServiceChargeBPS = 0
	fcCfg.FoodcourtRules = outlet.FoodcourtRules{
		Enabled:              true,
		DefaultCommissionBPS: 1500,
	}
	fcCfg.ReceiptFooterText = "1x Bayar QRIS untuk semua tenant — Pasarmaya Food Court!"
	settingsRaw, err := json.Marshal(fcCfg)
	if err != nil {
		log.Error("failed marshaling foodcourt settings", "err", err)
		os.Exit(1)
	}
	if _, err := q.UpsertOutletSettings(ctx, db.UpsertOutletSettingsParams{
		OutletID: o.ID,
		Config:   settingsRaw,
	}); err != nil {
		log.Error("failed upserting foodcourt settings", "err", err)
		os.Exit(1)
	}

	encSimKey, err := cryptoHelper.Encrypt("SIM-Midtrans-Dev-Server-Key-FC")
	if err != nil {
		log.Error("failed encrypting foodcourt sim key", "err", err)
		os.Exit(1)
	}
	if _, err := q.UpsertOutletPaymentConfig(ctx, db.UpsertOutletPaymentConfigParams{
		OutletID:           o.ID,
		Provider:           "MIDTRANS",
		IsProduction:       false,
		IsActive:           true,
		EncryptedServerKey: encSimKey,
		QrisAcquirer:       "gopay",
	}); err != nil {
		log.Error("failed upserting foodcourt payment config", "err", err)
		os.Exit(1)
	}

	// 3 Food Court Tenant Vendors with different commission_bps
	vBakmi, err := q.CreateFoodcourtVendor(ctx, db.CreateFoodcourtVendorParams{
		OutletID: o.ID, Name: "Bakmi Tiong Sim 1978", Slug: "bakmi-tiong-sim", CommissionBps: 1500,
		BankAccountInfo: []byte(`{"bank":"BCA","account":"1234567890","holder":"Bakmi Tiong Sim"}`), IsActive: true,
	})
	if err != nil {
		log.Error("failed creating vendor bakmi", "err", err)
		os.Exit(1)
	}
	vSate, err := q.CreateFoodcourtVendor(ctx, db.CreateFoodcourtVendorParams{
		OutletID: o.ID, Name: "Sate Taichan Senayan", Slug: "sate-taichan", CommissionBps: 1800,
		BankAccountInfo: []byte(`{"bank":"Mandiri","account":"9876543210","holder":"Sate Taichan Senayan"}`), IsActive: true,
	})
	if err != nil {
		log.Error("failed creating vendor sate", "err", err)
		os.Exit(1)
	}
	vMinum, err := q.CreateFoodcourtVendor(ctx, db.CreateFoodcourtVendorParams{
		OutletID: o.ID, Name: "Teh Tarik & Kopi Pojok", Slug: "teh-tarik-pojok", CommissionBps: 1200,
		BankAccountInfo: []byte(`{"bank":"BRI","account":"5556667778","holder":"Pojok Minuman"}`), IsActive: true,
	})
	if err != nil {
		log.Error("failed creating vendor minum", "err", err)
		os.Exit(1)
	}

	// 1 dedicated Kitchen Station per Food Court vendor
	stBakmi, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, VendorID: &vBakmi.ID, Name: "Booth Bakmi Tiong Sim", Code: "FC-BAKMI", SortOrder: 1,
	})
	if err != nil {
		log.Error("failed creating station bakmi", "err", err)
		os.Exit(1)
	}
	stSate, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, VendorID: &vSate.ID, Name: "Booth Sate Taichan", Code: "FC-SATE", SortOrder: 2,
	})
	if err != nil {
		log.Error("failed creating station sate", "err", err)
		os.Exit(1)
	}
	stMinum, err := q.CreateKitchenStation(ctx, db.CreateKitchenStationParams{
		OutletID: o.ID, VendorID: &vMinum.ID, Name: "Booth Teh Tarik Pojok", Code: "FC-DRINK", SortOrder: 3,
	})
	if err != nil {
		log.Error("failed creating station minum", "err", err)
		os.Exit(1)
	}

	for i := 1; i <= 6; i++ {
		code := fmt.Sprintf("FC-%02d", i)
		if _, err := q.CreateDiningTable(ctx, db.CreateDiningTableParams{
			OutletID:      o.ID,
			Code:          code,
			Label:         fmt.Sprintf("Meja %s", code),
			Area:          "ATRIUM",
			Capacity:      4,
			StaticQrToken: fmt.Sprintf("qr-fc-%02d", i),
		}); err != nil {
			log.Error("failed creating fc table", "err", err)
			os.Exit(1)
		}
	}

	staffSeeds := []db.CreateUserParams{
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Arif Owner Foodcourt", Email: "owner-fc@kedainusantara.id", PasswordHash: passHash, Role: "owner"},
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Maya Manager Foodcourt", Email: "manager-fc@kedainusantara.id", PasswordHash: passHash, Role: "manager", ManagerPinHash: pgtype.Text{String: pinHash, Valid: true}},
		{TenantID: &tenantID, OutletID: &o.ID, FullName: "Dika Kasir Foodcourt", Email: "kasir-fc@kedainusantara.id", PasswordHash: passHash, Role: "cashier"},
		{TenantID: &tenantID, OutletID: &o.ID, AssignedStationID: &stBakmi.ID, FullName: "Staf Booth Bakmi", Email: "dapur-fc@kedainusantara.id", PasswordHash: passHash, Role: "kitchen"},
	}
	for _, u := range staffSeeds {
		if _, err := q.CreateUser(ctx, u); err != nil {
			log.Error("failed creating foodcourt staff", "email", u.Email, "err", err)
			os.Exit(1)
		}
	}

	catBakmi, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, VendorID: &vBakmi.ID, Name: "Bakmi Tiong Sim", SortOrder: 1})
	if err != nil {
		log.Error("failed creating cat bakmi", "err", err)
		os.Exit(1)
	}
	catSate, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, VendorID: &vSate.ID, Name: "Sate Taichan Senayan", SortOrder: 2})
	if err != nil {
		log.Error("failed creating cat sate", "err", err)
		os.Exit(1)
	}
	catMinum, err := q.CreateCategory(ctx, db.CreateCategoryParams{OutletID: o.ID, VendorID: &vMinum.ID, Name: "Teh Tarik & Kopi Pojok", SortOrder: 3})
	if err != nil {
		log.Error("failed creating cat minum fc", "err", err)
		os.Exit(1)
	}

	fcProducts := []db.CreateProductParams{
		{OutletID: o.ID, CategoryID: catBakmi.ID, StationID: &stBakmi.ID, VendorID: &vBakmi.ID, Sku: "FC-B01", Name: "Bakmi Ayam Kampung Komplit", Description: "Mie keriting homemade dengan pangsit rebus, bakso sapi, dan ayam kampung.", PriceIdr: 38000, TrackStock: true, DailyStock: 45, IsAvailable: true, IsUpsellRecommended: true, SortOrder: 1},
		{OutletID: o.ID, CategoryID: catBakmi.ID, StationID: &stBakmi.ID, VendorID: &vBakmi.ID, Sku: "FC-B02", Name: "Kwetiau Siram Sapi Hotplate", Description: "Kwetiau lembut disiram kuah kental irisan daging sapi empuk.", PriceIdr: 44000, TrackStock: true, DailyStock: 30, IsAvailable: true, SortOrder: 2},
		{OutletID: o.ID, CategoryID: catSate.ID, StationID: &stSate.ID, VendorID: &vSate.ID, Sku: "FC-S01", Name: "Sate Taichan Dada (10 Tusuk)", Description: "Sate ayam bakar gurih dengan sambal rawit pedas dan jeruk nipis.", PriceIdr: 35000, TrackStock: true, DailyStock: 40, IsAvailable: true, IsUpsellRecommended: true, SortOrder: 1},
		{OutletID: o.ID, CategoryID: catSate.ID, StationID: &stSate.ID, VendorID: &vSate.ID, Sku: "FC-S02", Name: "Sate Kulit Crispy Taichan (10 Tusuk)", Description: "Kulit ayam renyah dibakar bumbu bawang putih + lontong.", PriceIdr: 37000, TrackStock: true, DailyStock: 35, IsAvailable: true, SortOrder: 2},
		{OutletID: o.ID, CategoryID: catMinum.ID, StationID: &stMinum.ID, VendorID: &vMinum.ID, Sku: "FC-M01", Name: "Es Teh Tarik Cincau Jumbo", Description: "Teh tarik creamy dengan cincau hitam segar.", PriceIdr: 18000, TrackStock: false, IsAvailable: true, IsUpsellRecommended: true, SortOrder: 1},
		{OutletID: o.ID, CategoryID: catMinum.ID, StationID: &stMinum.ID, VendorID: &vMinum.ID, Sku: "FC-M02", Name: "Kopi Susu Butterscotch Iced", Description: "Espresso house blend dengan sirup butterscotch lembut.", PriceIdr: 25000, TrackStock: false, IsAvailable: true, SortOrder: 2},
	}
	for _, p := range fcProducts {
		if _, err := q.CreateProduct(ctx, p); err != nil {
			log.Error("failed creating fc product", "sku", p.Sku, "err", err)
			os.Exit(1)
		}
	}

	ensureDevPrintInfra(ctx, q, o.ID, "pa_dev_pasarmaya_fc_001", "Mini PC Kasir Pasarmaya", log)
	log.Info("seed completed for FOODCOURT_MULTI_TENANT outlet", "outlet_slug", o.Slug, "outlet_id", o.ID.String())
}

func ensureDevPrintInfra(ctx context.Context, q *db.Queries, outletID uuid.UUID, rawKey, agentName string, log *slog.Logger) {
	existingAgents, err := q.ListPrintAgentsByOutlet(ctx, outletID)
	if err != nil {
		log.Warn("seed: failed listing print agents", "err", err)
		return
	}
	if len(existingAgents) > 0 {
		return
	}

	sum := sha256.Sum256([]byte(rawKey))
	agent, err := q.CreatePrintAgent(ctx, db.CreatePrintAgentParams{
		OutletID:     outletID,
		Name:         agentName,
		AgentKeyHash: hex.EncodeToString(sum[:]),
	})
	if err != nil {
		log.Warn("seed: failed creating dev print agent", "err", err)
		return
	}

	stations, err := q.ListKitchenStationsByOutlet(ctx, outletID)
	if err != nil {
		log.Warn("seed: failed listing stations for printers", "err", err)
		return
	}

	agentID := agent.ID
	if _, err := q.CreatePrinter(ctx, db.CreatePrinterParams{
		OutletID:         outletID,
		PrintAgentID:     &agentID,
		Name:             "Printer Kasir Utama (80mm)",
		Role:             "CASHIER_RECEIPT",
		ConnectionType:   "TCP_LAN",
		ConnectionTarget: "192.168.1.50:9100",
		PaperWidthMm:     80,
		Copies:           1,
		IsActive:         true,
	}); err != nil {
		log.Warn("seed: failed creating cashier printer", "err", err)
	}

	if len(stations) > 0 {
		stID := stations[0].ID
		if _, err := q.CreatePrinter(ctx, db.CreatePrinterParams{
			OutletID:         outletID,
			PrintAgentID:     &agentID,
			StationID:        &stID,
			Name:             "Printer Dapur Mie (58mm)",
			Role:             "KITCHEN_TICKET",
			ConnectionType:   "TCP_LAN",
			ConnectionTarget: "192.168.1.51:9100",
			PaperWidthMm:     58,
			Copies:           1,
			IsActive:         true,
		}); err != nil {
			log.Warn("seed: failed creating kitchen printer", "err", err)
		}
	}
}

import { useState } from "react";
import {
  Download,
  FolderKanban,
  ImagePlus,
  Pencil,
  Plus,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Wallet,
} from "lucide-react";
import {
  ApiClientError,
  createAdminCategory,
  createAdminProduct,
  deleteAdminCategory,
  deleteAdminProduct,
  setAdminProductModifierGroups,
  updateAdminCategory,
  updateAdminProduct,
  updateAdminProductStock,
  uploadAdminProductImage,
} from "@/lib/api";
import { downloadCSV } from "@/lib/csv";
import { formatIDR } from "@/lib/format";
import { resolveProductImage } from "@/lib/menu-visuals";
import type {
  FoodcourtVendor,
  KitchenStation,
  ModifierGroup,
  ProductView,
  PublicCatalog,
  ShiftReportRow,
  VoidAuditRow,
} from "@/lib/schemas";
import { AdminModifiersPanel } from "./admin-modifiers-panel";

interface AdminCatalogTabProps {
  outletId: string;
  accessToken: string;
  catalog: PublicCatalog | null;
  modifierGroups: ModifierGroup[];
  stations: KitchenStation[];
  vendors: FoodcourtVendor[];
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function AdminCatalogTab({
  outletId,
  accessToken,
  catalog,
  modifierGroups,
  stations,
  vendors,
  onRefresh,
  onToast,
}: AdminCatalogTabProps) {
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [priceInput, setPriceInput] = useState("25000");
  const [costInput, setCostInput] = useState("10000");
  const [categoryId, setCategoryId] = useState(
    catalog?.categories[0]?.id ?? ""
  );
  const [stationId, setStationId] = useState(stations[0]?.id ?? "");
  const [vendorId, setVendorId] = useState("");
  const [dailyStock, setDailyStock] = useState("25");
  const [pricingUnit, setPricingUnit] = useState<"PORTION" | "PER_100G">("PORTION");
  const [defaultWeightInput, setDefaultWeightInput] = useState("600");
  const [minWeightInput, setMinWeightInput] = useState("400");
  const [weightStepInput, setWeightStepInput] = useState("50");
  const [imageUrl, setImageUrl] = useState("");
  const [uploadingNewImg, setUploadingNewImg] = useState(false);
  const [creating, setCreating] = useState(false);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);
  const [modifierPickerProductId, setModifierPickerProductId] = useState<string | null>(null);
  const [pickedModifierIds, setPickedModifierIds] = useState<string[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Category CRUD state
  const [newCategoryName, setNewCategoryName] = useState("");
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState("");
  const [busyCategory, setBusyCategory] = useState(false);

  // Full Product Edit state
  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [editProdName, setEditProdName] = useState("");
  const [editProdSku, setEditProdSku] = useState("");
  const [editProdPrice, setEditProdPrice] = useState("");
  const [editProdCost, setEditProdCost] = useState("");
  const [editProdDesc, setEditProdDesc] = useState("");
  const [editProdCatId, setEditProdCatId] = useState("");
  const [editProdStationId, setEditProdStationId] = useState("");
  const [editProdVendorId, setEditProdVendorId] = useState("");
  const [editProdUpsell, setEditProdUpsell] = useState(false);
  const [editProdPricingUnit, setEditProdPricingUnit] = useState<"PORTION" | "PER_100G">("PORTION");
  const [editProdDefWeight, setEditProdDefWeight] = useState("600");
  const [editProdMinWeight, setEditProdMinWeight] = useState("400");
  const [editProdStepWeight, setEditProdStepWeight] = useState("50");

  async function handleUploadNewImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingNewImg(true);
    setErrorMsg(null);
    try {
      const uploaded = await uploadAdminProductImage(outletId, accessToken, file);
      setImageUrl(uploaded.url);
      onToast("Foto menu berhasil diunggah.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mengunggah foto."
      );
    } finally {
      setUploadingNewImg(false);
      e.target.value = "";
    }
  }

  async function handleReplaceProductImage(
    product: ProductView,
    e: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    setBusyProductId(product.id);
    setErrorMsg(null);
    try {
      const uploaded = await uploadAdminProductImage(outletId, accessToken, file);
      await updateAdminProduct(outletId, product.id, accessToken, {
        category_id: product.category_id,
        station_id: product.station_id ?? null,
        vendor_id: product.vendor_id ?? null,
        sku: product.sku,
        name: product.name,
        description: product.description,
        image_webp_url: uploaded.url,
        price_idr: product.price_idr,
        cost_idr: product.cost_idr,
        track_stock: product.track_stock,
        daily_stock: product.daily_stock,
        is_available: product.is_available,
        is_upsell_recommended: product.is_upsell_recommended,
        pricing_unit: product.pricing_unit,
        default_weight_grams: product.default_weight_grams,
        min_weight_grams: product.min_weight_grams,
        weight_step_grams: product.weight_step_grams,
      });
      await onRefresh();
      onToast(`Foto "${product.name}" berhasil diperbarui.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mengganti foto menu."
      );
    } finally {
      setBusyProductId(null);
      e.target.value = "";
    }
  }

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const chosenCat = categoryId || catalog?.categories[0]?.id;
    if (!chosenCat) {
      setErrorMsg("Belum ada kategori di outlet ini.");
      return;
    }
    const price = Number.parseInt(priceInput.replace(/\D/g, ""), 10);
    const cost = Number.parseInt(costInput.replace(/\D/g, ""), 10) || 0;
    const stock = Number.parseInt(dailyStock.replace(/\D/g, ""), 10);
    if (!Number.isFinite(price) || price < 0) {
      setErrorMsg("Harga IDR tidak valid.");
      return;
    }
    setCreating(true);
    try {
      await createAdminProduct(outletId, accessToken, {
        category_id: chosenCat,
        station_id: stationId || null,
        vendor_id: vendorId || null,
        sku: sku.trim(),
        name: name.trim(),
        description: description.trim(),
        image_webp_url: imageUrl.trim() || undefined,
        price_idr: price,
        cost_idr: cost,
        track_stock: true,
        daily_stock: Number.isFinite(stock) ? stock : 20,
        is_available: true,
        pricing_unit: pricingUnit,
        default_weight_grams:
          pricingUnit === "PER_100G"
            ? Number.parseInt(defaultWeightInput.replace(/\D/g, ""), 10) || 500
            : 0,
        min_weight_grams:
          pricingUnit === "PER_100G"
            ? Number.parseInt(minWeightInput.replace(/\D/g, ""), 10) || 200
            : 0,
        weight_step_grams:
          pricingUnit === "PER_100G"
            ? Number.parseInt(weightStepInput.replace(/\D/g, ""), 10) || 50
            : 100,
      });
      setSku("");
      setName("");
      setDescription("");
      setImageUrl("");
      setPricingUnit("PORTION");
      await onRefresh();
      onToast("Menu baru ditambahkan & cache Redis katalog otomatis di-refresh.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menambah menu."
      );
    } finally {
      setCreating(false);
    }
  };

  const handleQuickStock = async (
    productId: string,
    trackStock: boolean,
    nextStock: number,
    nextAvail: boolean
  ) => {
    setBusyProductId(productId);
    setErrorMsg(null);
    try {
      await updateAdminProductStock(outletId, productId, accessToken, {
        track_stock: trackStock,
        daily_stock: Math.max(0, nextStock),
        is_available: nextAvail,
      });
      await onRefresh();
      onToast("Stok & ketersediaan menu diperbarui (Redis di-invalidasi).");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal memperbarui stok."
      );
    } finally {
      setBusyProductId(null);
    }
  };

  async function handleSaveProductModifiers(productId: string) {
    setBusyProductId(productId);
    setErrorMsg(null);
    try {
      await setAdminProductModifierGroups(
        outletId,
        productId,
        accessToken,
        pickedModifierIds
      );
      setModifierPickerProductId(null);
      await onRefresh();
      onToast("Kaitan grup modifier menu berhasil disimpan.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menyimpan modifier menu."
      );
    } finally {
      setBusyProductId(null);
    }
  }

  async function handleCreateCategory(e: React.FormEvent) {
    e.preventDefault();
    if (!newCategoryName.trim() || busyCategory) return;
    setBusyCategory(true);
    setErrorMsg(null);
    try {
      await createAdminCategory(outletId, accessToken, {
        name: newCategoryName.trim(),
        sort_order: (catalog?.categories.length ?? 0) + 1,
      });
      setNewCategoryName("");
      await onRefresh();
      onToast("Kategori baru ditambahkan.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menambah kategori."
      );
    } finally {
      setBusyCategory(false);
    }
  }

  async function handleRenameCategory(catId: string, sortOrder: number) {
    if (!editingCatName.trim() || busyCategory) return;
    setBusyCategory(true);
    setErrorMsg(null);
    try {
      await updateAdminCategory(outletId, catId, accessToken, {
        name: editingCatName.trim(),
        sort_order: sortOrder,
        is_active: true,
      });
      setEditingCatId(null);
      await onRefresh();
      onToast("Nama kategori diperbarui.");
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal mengubah kategori."
      );
    } finally {
      setBusyCategory(false);
    }
  }

  async function handleDeleteCategory(catId: string, catName: string) {
    setBusyCategory(true);
    setErrorMsg(null);
    try {
      await deleteAdminCategory(outletId, catId, accessToken);
      await onRefresh();
      onToast(`Kategori "${catName}" dihapus.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError
          ? err.message
          : "Gagal menghapus kategori (pastikan tidak ada menu di dalamnya)."
      );
    } finally {
      setBusyCategory(false);
    }
  }

  function startEditProduct(p: ProductView) {
    setEditingProductId(p.id);
    setModifierPickerProductId(null);
    setEditProdName(p.name);
    setEditProdSku(p.sku);
    setEditProdPrice(String(p.price_idr));
    setEditProdCost(String(p.cost_idr ?? 0));
    setEditProdDesc(p.description);
    setEditProdCatId(p.category_id);
    setEditProdStationId(p.station_id ?? "");
    setEditProdVendorId(p.vendor_id ?? "");
    setEditProdUpsell(p.is_upsell_recommended);
    setEditProdPricingUnit(p.pricing_unit === "PER_100G" ? "PER_100G" : "PORTION");
    setEditProdDefWeight(String(p.default_weight_grams || 600));
    setEditProdMinWeight(String(p.min_weight_grams || 400));
    setEditProdStepWeight(String(p.weight_step_grams || 50));
    setErrorMsg(null);
  }

  async function handleSaveEditProduct(p: ProductView) {
    const price = Number.parseInt(editProdPrice.replace(/\D/g, ""), 10);
    const cost = Number.parseInt(editProdCost.replace(/\D/g, ""), 10) || 0;
    if (!editProdName.trim() || !Number.isFinite(price) || price < 0) {
      setErrorMsg("Nama menu dan harga IDR wajib valid.");
      return;
    }
    setBusyProductId(p.id);
    setErrorMsg(null);
    try {
      await updateAdminProduct(outletId, p.id, accessToken, {
        category_id: editProdCatId || p.category_id,
        station_id: editProdStationId || null,
        vendor_id: editProdVendorId || null,
        sku: editProdSku.trim(),
        name: editProdName.trim(),
        description: editProdDesc.trim(),
        image_webp_url: p.image_webp_url,
        price_idr: price,
        cost_idr: cost,
        track_stock: p.track_stock,
        daily_stock: p.daily_stock,
        is_available: p.is_available,
        is_upsell_recommended: editProdUpsell,
        pricing_unit: editProdPricingUnit,
        default_weight_grams:
          editProdPricingUnit === "PER_100G"
            ? Number.parseInt(editProdDefWeight.replace(/\D/g, ""), 10) || 500
            : 0,
        min_weight_grams:
          editProdPricingUnit === "PER_100G"
            ? Number.parseInt(editProdMinWeight.replace(/\D/g, ""), 10) || 200
            : 0,
        weight_step_grams:
          editProdPricingUnit === "PER_100G"
            ? Number.parseInt(editProdStepWeight.replace(/\D/g, ""), 10) || 50
            : 100,
      });
      setEditingProductId(null);
      await onRefresh();
      onToast(`Detail & HPP "${editProdName.trim()}" disimpan.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal memperbarui menu."
      );
    } finally {
      setBusyProductId(null);
    }
  }

  async function handleDeleteProduct(product: ProductView) {
    setBusyProductId(product.id);
    setErrorMsg(null);
    try {
      await deleteAdminProduct(outletId, product.id, accessToken);
      await onRefresh();
      onToast(`Menu "${product.name}" dihapus dari katalog.`);
    } catch (err) {
      setErrorMsg(
        err instanceof ApiClientError ? err.message : "Gagal menghapus menu."
      );
    } finally {
      setBusyProductId(null);
    }
  }

  return (
    <div className="space-y-5">
      {errorMsg ? (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {errorMsg}
        </div>
      ) : null}

      {/* Create New Product Form with Image Upload */}
      <form
        onSubmit={(e) => void handleCreateProduct(e)}
        className="space-y-3 rounded-xl border border-border-subtle bg-white p-4"
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="block text-xs font-bold text-text-secondary">
              Nama Menu Baru
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Contoh: Es Kopi Caramel"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-sm text-text-primary"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-text-secondary">SKU</label>
            <input
              type="text"
              value={sku}
              onChange={(e) => setSku(e.target.value)}
              placeholder="MNU-99"
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm text-text-primary"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Harga (IDR)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={priceInput}
              onChange={(e) => setPriceInput(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Kategori
            </label>
            <select
              value={categoryId || catalog?.categories[0]?.id || ""}
              onChange={(e) => setCategoryId(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
            >
              {(catalog?.categories ?? []).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Stasiun Dapur
            </label>
            <select
              value={stationId}
              onChange={(e) => setStationId(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
            >
              {stations.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="lg:col-span-2">
            <label className="block text-xs font-bold text-text-secondary">
              Deskripsi Singkat (Opsional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Deskripsi menggugah selera untuk pelanggan..."
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
            />
          </div>

          {vendors.length > 0 ? (
            <div>
              <label className="block text-xs font-bold text-text-secondary">
                Tenant Food Court
              </label>
              <select
                value={vendorId}
                onChange={(e) => setVendorId(e.target.value)}
                className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
              >
                <option value="">-- Umum Outlet --</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({(v.commission_bps / 100).toFixed(1)}%)
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              HPP / Modal (IDR)
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={costInput}
              onChange={(e) => setCostInput(e.target.value.replace(/\D/g, ""))}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Stok Harian
            </label>
            <input
              type="text"
              inputMode="numeric"
              value={dailyStock}
              onChange={(e) => setDailyStock(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle px-3 font-mono text-sm font-bold tabular-nums text-text-primary"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Foto Menu (WebP/JPG/PNG)
            </label>
            <div className="mt-1 flex items-center gap-2">
              {imageUrl ? (
                <img
                  src={imageUrl}
                  alt="Preview"
                  className="h-11 w-11 shrink-0 rounded-lg border border-border-subtle object-cover"
                />
              ) : null}
              <label className="flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-dashed border-text-secondary/40 bg-canvas px-3 text-xs font-bold text-text-secondary hover:bg-surface-tonal">
                <ImagePlus className="h-4 w-4" />
                <span>{uploadingNewImg ? "Mengunggah..." : "Unggah Foto"}</span>
                <input
                  type="file"
                  accept="image/webp,image/jpeg,image/png"
                  disabled={uploadingNewImg}
                  onChange={(e) => void handleUploadNewImage(e)}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-text-secondary">
              Satuan Harga
            </label>
            <select
              value={pricingUnit}
              onChange={(e) =>
                setPricingUnit(e.target.value as "PORTION" | "PER_100G")
              }
              className="mt-1 min-h-11 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
            >
              <option value="PORTION">Per Porsi / Item</option>
              <option value="PER_100G">Timbangan (Per 100g / Ons)</option>
            </select>
          </div>

          {pricingUnit === "PER_100G" ? (
            <div className="grid grid-cols-3 gap-2 lg:col-span-2">
              <div>
                <label className="block text-[11px] font-bold text-amber-900">
                  Default (g)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={defaultWeightInput}
                  onChange={(e) =>
                    setDefaultWeightInput(e.target.value.replace(/\D/g, ""))
                  }
                  className="mt-1 min-h-11 w-full rounded-lg border border-amber-300 bg-amber-50 px-2 font-mono text-xs font-bold text-text-primary"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-amber-900">
                  Min (g)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={minWeightInput}
                  onChange={(e) =>
                    setMinWeightInput(e.target.value.replace(/\D/g, ""))
                  }
                  className="mt-1 min-h-11 w-full rounded-lg border border-amber-300 bg-amber-50 px-2 font-mono text-xs font-bold text-text-primary"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-amber-900">
                  Step (g)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={weightStepInput}
                  onChange={(e) =>
                    setWeightStepInput(e.target.value.replace(/\D/g, ""))
                  }
                  className="mt-1 min-h-11 w-full rounded-lg border border-amber-300 bg-amber-50 px-2 font-mono text-xs font-bold text-text-primary"
                />
              </div>
            </div>
          ) : null}

          <div className="flex items-end">
            <button
              type="submit"
              disabled={creating || uploadingNewImg}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
            >
              <Plus className="h-4 w-4" />
              {creating ? "Menyimpan..." : "Tambah Menu"}
            </button>
          </div>
        </div>
      </form>

      {/* Category CRUD Management Strip */}
      <div className="space-y-3 rounded-xl border border-border-subtle bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <FolderKanban className="h-4 w-4 text-text-secondary" />
            <span>Kategori Menu ({catalog?.categories.length ?? 0})</span>
          </h3>
          <form
            onSubmit={(e) => void handleCreateCategory(e)}
            className="flex items-center gap-2"
          >
            <input
              type="text"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="Nama kategori baru..."
              className="min-h-10 rounded-lg border border-border-subtle px-3 text-xs text-text-primary"
            />
            <button
              type="submit"
              disabled={busyCategory || !newCategoryName.trim()}
              className="inline-flex min-h-10 items-center gap-1 rounded-lg bg-brand-primary px-3 text-xs font-bold text-white hover:opacity-92 disabled:bg-zinc-400"
            >
              <Plus className="h-3.5 w-3.5" /> Tambah
            </button>
          </form>
        </div>

        <div className="flex flex-wrap gap-2">
          {(catalog?.categories ?? []).map((cat) => {
            const isEditingCat = editingCatId === cat.id;
            return (
              <div
                key={cat.id}
                className="flex items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-2.5 py-1.5 text-xs"
              >
                {isEditingCat ? (
                  <>
                    <input
                      type="text"
                      value={editingCatName}
                      onChange={(e) => setEditingCatName(e.target.value)}
                      className="h-7 w-32 rounded border border-border-subtle bg-white px-2 text-xs font-semibold text-text-primary"
                    />
                    <button
                      type="button"
                      disabled={busyCategory}
                      onClick={() =>
                        void handleRenameCategory(cat.id, cat.sort_order)
                      }
                      className="rounded bg-brand-primary px-2 py-1 text-[11px] font-bold text-white"
                    >
                      Simpan
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCatId(null)}
                      className="rounded border border-border-subtle bg-white px-2 py-1 text-[11px] font-semibold text-text-secondary"
                    >
                      Batal
                    </button>
                  </>
                ) : (
                  <>
                    <span className="font-bold text-text-primary">{cat.name}</span>
                    <button
                      type="button"
                      aria-label={`Ubah kategori ${cat.name}`}
                      onClick={() => {
                        setEditingCatId(cat.id);
                        setEditingCatName(cat.name);
                      }}
                      className="rounded p-1 text-text-secondary hover:bg-border-subtle hover:text-text-primary"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={busyCategory}
                      aria-label={`Hapus kategori ${cat.name}`}
                      onClick={() => void handleDeleteCategory(cat.id, cat.name)}
                      className="rounded p-1 text-text-secondary/75 hover:bg-red-50 hover:text-red-600"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Live Stock, Photo & Modifier Assignment List */}
      <div className="rounded-xl border border-border-subtle bg-white p-5">
        <h3 className="text-sm font-bold text-text-primary">
          Katalog Menu, Foto &amp; Kontrol Stok ({catalog?.products.length ?? 0}{" "}
          Menu)
        </h3>
        <div className="mt-3 divide-y divide-border-subtle/70">
          {(catalog?.products ?? []).map((p) => {
            const busy = busyProductId === p.id;
            const pickingMods = modifierPickerProductId === p.id;
            const isEditingProd = editingProductId === p.id;
            return (
              <div key={p.id} className="space-y-3 py-3.5 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <img
                      src={resolveProductImage(p)}
                      alt={p.name}
                      className="h-12 w-12 shrink-0 rounded-xl border border-border-subtle bg-canvas object-cover"
                    />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-text-secondary">
                          {p.sku || "—"}
                        </span>
                        <span className="font-bold text-text-primary">{p.name}</span>
                        <span className="font-mono text-xs font-bold tabular-nums text-text-secondary">
                          {formatIDR(p.price_idr)}
                          {p.pricing_unit === "PER_100G" ? " / 100g" : ""}
                        </span>
                        {p.pricing_unit === "PER_100G" ? (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                            Timbangan ({p.default_weight_grams}g)
                          </span>
                        ) : null}
                        {p.cost_idr > 0 ? (
                          <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-bold tabular-nums text-emerald-800">
                            HPP {formatIDR(p.cost_idr)}
                          </span>
                        ) : null}
                        {p.is_upsell_recommended ? (
                          <span className="rounded bg-orange-50 px-1.5 py-0.5 text-[10px] font-bold text-orange-700">
                            Favorit
                          </span>
                        ) : null}
                      </div>
                      {p.modifier_groups.length > 0 ? (
                        <p className="mt-0.5 text-[11px] font-medium text-text-secondary">
                          Modifier:{" "}
                          {p.modifier_groups.map((mg) => mg.name).join(" • ")}
                        </p>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        isEditingProd
                          ? setEditingProductId(null)
                          : startEditProduct(p)
                      }
                      className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs font-bold text-text-secondary hover:bg-surface-tonal"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      <span>Edit</span>
                    </button>

                    <label className="inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs font-bold text-text-secondary hover:bg-surface-tonal">
                      <ImagePlus className="h-3.5 w-3.5" />
                      <span>Foto</span>
                      <input
                        type="file"
                        accept="image/webp,image/jpeg,image/png"
                        disabled={busy}
                        onChange={(e) => void handleReplaceProductImage(p, e)}
                        className="hidden"
                      />
                    </label>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (pickingMods) {
                          setModifierPickerProductId(null);
                        } else {
                          setModifierPickerProductId(p.id);
                          setPickedModifierIds(p.modifier_groups.map((mg) => mg.id));
                        }
                      }}
                      className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-2.5 text-xs font-bold text-text-secondary hover:bg-surface-tonal"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5" />
                      <span>Modifier ({p.modifier_groups.length})</span>
                    </button>

                    {p.track_stock ? (
                      <div className="flex items-center gap-1 rounded-lg border border-border-subtle bg-canvas px-2 py-1">
                        <button
                          type="button"
                          disabled={busy || p.daily_stock <= 0}
                          onClick={() =>
                            void handleQuickStock(
                              p.id,
                              true,
                              p.daily_stock - 5,
                              p.daily_stock - 5 > 0
                            )
                          }
                          className="h-8 w-8 rounded bg-white text-xs font-bold text-text-primary hover:bg-border-subtle disabled:opacity-40"
                        >
                          -5
                        </button>
                        <span className="min-w-14 text-center font-mono text-xs font-bold tabular-nums text-text-primary">
                          Stok {p.daily_stock}
                        </span>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void handleQuickStock(
                              p.id,
                              true,
                              p.daily_stock + 10,
                              true
                            )
                          }
                          className="h-8 w-8 rounded bg-white text-xs font-bold text-text-primary hover:bg-border-subtle disabled:opacity-40"
                        >
                          +10
                        </button>
                      </div>
                    ) : (
                      <span className="rounded bg-surface-tonal px-2 py-1 text-xs font-semibold text-text-secondary">
                        Unlimited
                      </span>
                    )}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void handleQuickStock(
                          p.id,
                          p.track_stock,
                          p.daily_stock > 0 ? p.daily_stock : p.track_stock ? 10 : 0,
                          !p.is_available
                        )
                      }
                      className={`min-h-10 min-w-24 rounded-lg px-3 text-xs font-bold transition ${
                        p.is_available
                          ? "bg-emerald-100 text-emerald-800 hover:bg-emerald-200"
                          : "bg-red-100 text-red-700 hover:bg-red-200"
                      }`}
                    >
                      {p.is_available ? "TERSEDIA" : "HABIS"}
                    </button>

                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Hapus ${p.name}`}
                      onClick={() => void handleDeleteProduct(p)}
                      className="flex h-10 w-10 items-center justify-center rounded-lg border border-border-subtle text-text-secondary hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* Inline Full Product Edit Panel */}
                {isEditingProd ? (
                  <div className="space-y-3 rounded-xl border border-border-subtle bg-canvas p-4">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          Nama Menu
                        </label>
                        <input
                          type="text"
                          value={editProdName}
                          onChange={(e) => setEditProdName(e.target.value)}
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs font-semibold text-text-primary"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          SKU
                        </label>
                        <input
                          type="text"
                          value={editProdSku}
                          onChange={(e) => setEditProdSku(e.target.value)}
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 font-mono text-xs text-text-primary"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          Harga Jual (IDR)
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={editProdPrice}
                          onChange={(e) =>
                            setEditProdPrice(e.target.value.replace(/\D/g, ""))
                          }
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 font-mono text-xs font-bold text-text-primary"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          HPP / Modal (IDR)
                        </label>
                        <input
                          type="text"
                          inputMode="numeric"
                          value={editProdCost}
                          onChange={(e) =>
                            setEditProdCost(e.target.value.replace(/\D/g, ""))
                          }
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 font-mono text-xs font-bold text-text-primary"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          Kategori
                        </label>
                        <select
                          value={editProdCatId}
                          onChange={(e) => setEditProdCatId(e.target.value)}
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold text-text-primary"
                        >
                          {(catalog?.categories ?? []).map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          Stasiun Dapur
                        </label>
                        <select
                          value={editProdStationId}
                          onChange={(e) => setEditProdStationId(e.target.value)}
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold text-text-primary"
                        >
                          <option value="">-- Otomatis --</option>
                          {stations.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-text-secondary">
                          Satuan Harga
                        </label>
                        <select
                          value={editProdPricingUnit}
                          onChange={(e) =>
                            setEditProdPricingUnit(
                              e.target.value as "PORTION" | "PER_100G"
                            )
                          }
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold text-text-primary"
                        >
                          <option value="PORTION">Per Porsi</option>
                          <option value="PER_100G">Per 100g (Timbangan)</option>
                        </select>
                      </div>
                      {editProdPricingUnit === "PER_100G" ? (
                        <div className="grid grid-cols-3 gap-1.5">
                          <div>
                            <label className="block text-[10px] font-bold text-amber-900">
                              Default (g)
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={editProdDefWeight}
                              onChange={(e) =>
                                setEditProdDefWeight(
                                  e.target.value.replace(/\D/g, "")
                                )
                              }
                              className="mt-1 min-h-10 w-full rounded-lg border border-amber-300 bg-white px-2 font-mono text-xs font-bold text-text-primary"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-amber-900">
                              Min (g)
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={editProdMinWeight}
                              onChange={(e) =>
                                setEditProdMinWeight(
                                  e.target.value.replace(/\D/g, "")
                                )
                              }
                              className="mt-1 min-h-10 w-full rounded-lg border border-amber-300 bg-white px-2 font-mono text-xs font-bold text-text-primary"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-bold text-amber-900">
                              Step (g)
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={editProdStepWeight}
                              onChange={(e) =>
                                setEditProdStepWeight(
                                  e.target.value.replace(/\D/g, "")
                                )
                              }
                              className="mt-1 min-h-10 w-full rounded-lg border border-amber-300 bg-white px-2 font-mono text-xs font-bold text-text-primary"
                            />
                          </div>
                        </div>
                      ) : null}
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-bold text-text-secondary">
                          Deskripsi
                        </label>
                        <input
                          type="text"
                          value={editProdDesc}
                          onChange={(e) => setEditProdDesc(e.target.value)}
                          className="mt-1 min-h-10 w-full rounded-lg border border-border-subtle bg-white px-2.5 text-xs text-text-primary"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-4">
                        <label className="flex items-center gap-2 text-xs font-bold text-text-primary">
                          <input
                            type="checkbox"
                            checked={editProdUpsell}
                            onChange={(e) => setEditProdUpsell(e.target.checked)}
                            className="h-4 w-4 accent-zinc-900"
                          />
                          Tampilkan sebagai Menu Favorit / Rekomendasi Upsell
                        </label>
                        {vendors.length > 0 ? (
                          <select
                            value={editProdVendorId}
                            onChange={(e) => setEditProdVendorId(e.target.value)}
                            className="min-h-9 rounded-lg border border-border-subtle bg-white px-2 text-xs font-semibold text-text-primary"
                          >
                            <option value="">-- Umum Outlet --</option>
                            {vendors.map((v) => (
                              <option key={v.id} value={v.id}>
                                Booth: {v.name}
                              </option>
                            ))}
                          </select>
                        ) : null}
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingProductId(null)}
                          className="min-h-9 rounded-lg border border-border-subtle bg-white px-3 text-xs font-bold text-text-secondary"
                        >
                          Batal
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSaveEditProduct(p)}
                          className="min-h-9 rounded-lg bg-brand-primary px-4 text-xs font-bold text-white hover:opacity-92"
                        >
                          Simpan Menu
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* Inline Modifier Group Picker */}
                {pickingMods ? (
                  <div className="rounded-xl border border-border-subtle bg-canvas p-3.5">
                    <p className="text-xs font-bold text-text-primary">
                      Pilih Grup Modifier yang Tampil untuk &ldquo;{p.name}&rdquo;:
                    </p>
                    {modifierGroups.length === 0 ? (
                      <p className="mt-1.5 text-xs text-text-secondary">
                        Buat grup modifier di panel bawah terlebih dahulu.
                      </p>
                    ) : (
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {modifierGroups.map((mg) => {
                          const checked = pickedModifierIds.includes(mg.id);
                          return (
                            <label
                              key={mg.id}
                              className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-xs font-bold ${
                                checked
                                  ? "border-brand-primary bg-brand-primary text-white"
                                  : "border-border-subtle bg-white text-text-secondary"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  setPickedModifierIds((prev) =>
                                    prev.includes(mg.id)
                                      ? prev.filter((id) => id !== mg.id)
                                      : [...prev, mg.id]
                                  )
                                }
                                className="h-3.5 w-3.5 accent-orange-500"
                              />
                              <span>{mg.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                    <div className="mt-3 flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setModifierPickerProductId(null)}
                        className="min-h-9 rounded-lg border border-border-subtle bg-white px-3 text-xs font-bold text-text-secondary"
                      >
                        Batal
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleSaveProductModifiers(p.id)}
                        className="min-h-9 rounded-lg bg-brand-primary px-3.5 text-xs font-bold text-white"
                      >
                        Simpan Modifier
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {/* Dedicated Modifier Group & Option CRUD Panel */}
      <AdminModifiersPanel
        outletId={outletId}
        accessToken={accessToken}
        modifierGroups={modifierGroups}
        onRefresh={onRefresh}
        onToast={onToast}
      />
    </div>
  );
}

interface AdminReportsTabProps {
  shifts: ShiftReportRow[];
  voids: VoidAuditRow[];
}

export function AdminReportsTab({ shifts, voids }: AdminReportsTabProps) {
  function handleExportShiftsCSV() {
    downloadCSV(
      "laporan-shift-kasir.csv",
      [
        "Kasir",
        "Email",
        "Status",
        "Dibuka",
        "Ditutup",
        "Modal Awal (IDR)",
        "Expected (IDR)",
        "Aktual (IDR)",
        "Selisih (IDR)",
      ],
      shifts.map((sh) => [
        sh.cashier_name,
        sh.cashier_email,
        sh.status,
        new Date(sh.opened_at).toLocaleString("id-ID"),
        sh.closed_at ? new Date(sh.closed_at).toLocaleString("id-ID") : "",
        sh.opening_cash_idr,
        sh.expected_cash_idr,
        sh.actual_cash_idr ?? "",
        sh.variance_cash_idr ?? "",
      ])
    );
  }

  function handleExportVoidsCSV() {
    downloadCSV(
      "laporan-audit-void.csv",
      [
        "No Order",
        "Waktu",
        "Tipe Aksi",
        "Diminta Oleh",
        "Diotorisasi Manager",
        "Alasan",
        "Nominal (IDR)",
      ],
      voids.map((va) => [
        va.order_number,
        new Date(va.created_at).toLocaleString("id-ID"),
        va.action_type,
        va.requested_by_name,
        va.authorized_by_name,
        va.reason,
        va.amount_idr,
      ])
    );
  }

  return (
    <div className="space-y-5">
      {/* Shift Reconciliation Table */}
      <div className="rounded-xl border border-border-subtle bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <Wallet className="h-4 w-4" />
            Rekap Shift &amp; Rekonsiliasi Kasir ({shifts.length})
          </h3>
          {shifts.length > 0 ? (
            <button
              type="button"
              onClick={handleExportShiftsCSV}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV Shift</span>
            </button>
          ) : null}
        </div>
        {shifts.length === 0 ? (
          <p className="mt-4 text-xs text-text-secondary">
            Belum ada riwayat shift kasir.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border-subtle font-bold uppercase tracking-wider text-text-secondary">
                  <th className="py-2 pr-3">Kasir</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3 text-right">Modal Awal</th>
                  <th className="py-2 pr-3 text-right">Expected</th>
                  <th className="py-2 pr-3 text-right">Aktual</th>
                  <th className="py-2 text-right">Selisih</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle/70">
                {shifts.map((sh) => (
                  <tr key={sh.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-bold text-text-primary">
                        {sh.cashier_name}
                      </p>
                      <p className="text-[11px] text-text-secondary">
                        {new Date(sh.opened_at).toLocaleString("id-ID")}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`rounded px-2 py-0.5 font-bold ${
                          sh.status === "OPEN"
                            ? "bg-amber-100 text-amber-900"
                            : "bg-surface-tonal text-text-secondary"
                        }`}
                      >
                        {sh.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {formatIDR(sh.opening_cash_idr)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {formatIDR(sh.expected_cash_idr)}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {sh.actual_cash_idr != null
                        ? formatIDR(sh.actual_cash_idr)
                        : "—"}
                    </td>
                    <td
                      className={`py-2.5 text-right font-mono font-bold tabular-nums ${
                        (sh.variance_cash_idr ?? 0) === 0
                          ? "text-emerald-700"
                          : "text-red-700"
                      }`}
                    >
                      {sh.variance_cash_idr != null
                        ? `${sh.variance_cash_idr > 0 ? "+" : ""}${formatIDR(sh.variance_cash_idr)}`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Void Audit Trail */}
      <div className="rounded-xl border border-border-subtle bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-text-primary">
            <ShieldAlert className="h-4 w-4 text-red-600" />
            Audit Log Void (Otorisasi PIN Manajer) ({voids.length})
          </h3>
          {voids.length > 0 ? (
            <button
              type="button"
              onClick={handleExportVoidsCSV}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-border-subtle bg-canvas px-3 text-xs font-bold text-text-primary hover:bg-surface-tonal"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV Void</span>
            </button>
          ) : null}
        </div>
        {voids.length === 0 ? (
          <p className="mt-4 text-xs text-text-secondary">
            Belum ada catatan void pada outlet ini.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border-subtle font-bold uppercase tracking-wider text-text-secondary">
                  <th className="py-2 pr-3">Waktu / Order</th>
                  <th className="py-2 pr-3">Aksi</th>
                  <th className="py-2 pr-3">Diminta / Otorisasi</th>
                  <th className="py-2 pr-3">Alasan</th>
                  <th className="py-2 text-right">Nominal</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-subtle/70">
                {voids.map((va) => (
                  <tr key={va.id}>
                    <td className="py-2.5 pr-3">
                      <p className="font-mono font-bold text-text-primary">
                        {va.order_number}
                      </p>
                      <p className="text-[11px] text-text-secondary">
                        {new Date(va.created_at).toLocaleString("id-ID")}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="rounded bg-red-100 px-2 py-0.5 font-bold text-red-700">
                        {va.action_type}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-text-secondary">
                      <p>Req: {va.requested_by_name}</p>
                      <p className="font-semibold text-text-primary">
                        Mgr: {va.authorized_by_name}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 text-text-secondary">{va.reason}</td>
                    <td className="py-2.5 text-right font-mono font-bold tabular-nums text-red-700">
                      {formatIDR(va.amount_idr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

import type { ProductView } from "@/lib/schemas";

const SKU_IMAGE_MAP: Record<string, string> = {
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
};

/**
 * Resolves a lightweight WebP menu image URL for a product.
 * Prefers the database `image_webp_url`, falling back to curated culinary visuals
 * by SKU or dish keyword so mobile cards always display appetizing photography.
 */
export function resolveProductImage(
  product: Pick<ProductView, "image_webp_url" | "sku" | "name">
): string {
  const direct = product.image_webp_url?.trim();
  if (direct) return direct;

  const skuKey = product.sku?.trim().toUpperCase();
  if (skuKey && SKU_IMAGE_MAP[skuKey]) {
    return SKU_IMAGE_MAP[skuKey];
  }

  const lower = product.name.toLowerCase();
  if (lower.includes("matcha") || lower.includes("green tea")) {
    return "/images/menu/matcha-latte.webp";
  }
  if (lower.includes("kopi") || lower.includes("coffee") || lower.includes("espresso") || lower.includes("cold brew") || lower.includes("latte")) {
    return "/images/menu/kopi-gula-aren.webp";
  }
  if (lower.includes("croissant") || lower.includes("chocolat") || lower.includes("pastry")) {
    return "/images/menu/croissant-pastry.webp";
  }
  if (lower.includes("sate")) {
    return "/images/menu/sate-grill.webp";
  }
  if (lower.includes("gurame") || lower.includes("ikan") || lower.includes("liwet") || lower.includes("sayur")) {
    return "/images/menu/gurame-bakar.webp";
  }
  if (lower.includes("ayam") && (lower.includes("goreng") || lower.includes("kremes") || lower.includes("bakar"))) {
    return "/images/menu/ayam-kremes.webp";
  }
  if (lower.includes("bakmi") || lower.includes("kwetiau")) {
    return "/images/menu/bakmi-komplit.webp";
  }
  if (lower.includes("mie")) {
    return "/images/menu/mie-pedas.webp";
  }
  if (lower.includes("dimsum") || lower.includes("siomay") || lower.includes("udang") || lower.includes("pangsit")) {
    return "/images/menu/dimsum-crispy.webp";
  }
  if (lower.includes("teh") || lower.includes("cendol") || lower.includes("cincau")) {
    return "/images/menu/es-teh-tarik.webp";
  }
  if (lower.includes("es ") || lower.includes("kelapa") || lower.includes("air") || lower.includes("jeruk")) {
    return "/images/menu/es-buah-segar.webp";
  }
  return "/images/menu/mie-pedas.webp";
}

export function resolveOutletCoverImage(slug: string, operationMode: string): string {
  if (slug.includes("kopi") || operationMode === "CAFE_ORDER_AHEAD") {
    return "/images/menu/kopi-gula-aren.webp";
  }
  if (slug.includes("saung") || operationMode === "RESTO_OPEN_BILL") {
    return "/images/menu/gurame-bakar.webp";
  }
  if (slug.includes("foodcourt") || operationMode === "FOODCOURT_MULTI_TENANT") {
    return "/images/menu/bakmi-komplit.webp";
  }
  return "/images/menu/mie-pedas.webp";
}

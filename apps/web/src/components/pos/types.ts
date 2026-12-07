import type { ModifierItem, ProductView } from "@/lib/schemas";

export interface POSCartItem {
  key: string;
  product: ProductView;
  quantity: number;
  selectedModifiers: ModifierItem[];
  notes: string;
  unitTotalIDR: number;
  lineTotalIDR: number;
}

import type { ModifierItem, ProductView } from "@/lib/schemas";

export interface POSCartItem {
  key: string;
  product: ProductView;
  quantity: number;
  weightGrams?: number;
  weightConfirmed?: boolean;
  selectedModifiers: ModifierItem[];
  notes: string;
  unitTotalIDR: number;
  lineTotalIDR: number;
}

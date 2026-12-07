import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "QSR Cafe & Resto O2O",
    short_name: "QSR Order",
    description: "One-Engine Multi-Mode QSR, Cafe & Resto O2O Ordering Platform",
    start_url: "/",
    display: "standalone",
    background_color: "#F8FAFC",
    theme_color: "#18181B",
  };
}

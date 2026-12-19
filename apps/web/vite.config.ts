import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ["VITE_", "NEXT_PUBLIC_"]);
  const rawApiBase =
    env.VITE_API_BASE_URL ||
    env.NEXT_PUBLIC_API_BASE_URL ||
    "http://localhost:8080/api/v1";
  const apiOrigin = rawApiBase.replace(/\/api\/v1\/?$/, "") || "http://localhost:8080";

  return {
    plugins: [react(), tailwindcss()],
    envPrefix: ["VITE_", "NEXT_PUBLIC_"],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    server: {
      port: 3000,
      host: true,
      proxy: {
        "/uploads": {
          target: apiOrigin,
          changeOrigin: true,
        },
      },
    },
    preview: {
      port: 3000,
      host: true,
    },
    build: {
      target: "es2022",
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks: {
            "vendor-react": ["react", "react-dom", "react-router-dom"],
            "vendor-state": ["zustand", "zod", "dexie"],
            "vendor-ui": ["lucide-react", "qrcode"],
          },
        },
      },
    },
  };
});

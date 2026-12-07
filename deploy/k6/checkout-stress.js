import http from "k6/http";
import { check, sleep } from "k6";

/**
 * k6 Load & Checkout Stress Test — One-Engine Multi-Mode QSR O2O Platform
 *
 * Usage (staging / local):
 *   k6 run -e BASE_URL=http://localhost:8080/api/v1 -e OUTLET_SLUG=kedai-nusantara deploy/k6/checkout-stress.js
 */
export const options = {
  scenarios: {
    browse_catalog_burst: {
      executor: "ramping-vus",
      startVUs: 5,
      stages: [
        { duration: "15s", target: 30 },
        { duration: "30s", target: 50 },
        { duration: "10s", target: 0 },
      ],
      exec: "browseMenu",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<250"],
  },
};

const BASE_URL = __ENV.BASE_URL || "http://localhost:8080/api/v1";
const OUTLET_SLUG = __ENV.OUTLET_SLUG || "kedai-nusantara";
const TABLE_TOKEN = __ENV.TABLE_TOKEN || "qr-kedai-m01";

export function browseMenu() {
  const bootRes = http.get(
    `${BASE_URL}/public/outlets/${OUTLET_SLUG}/bootstrap?table_token=${TABLE_TOKEN}`
  );
  check(bootRes, {
    "bootstrap status 200": (r) => r.status === 200,
  });

  const catRes = http.get(`${BASE_URL}/public/outlets/${OUTLET_SLUG}/catalog`);
  check(catRes, {
    "catalog status 200": (r) => r.status === 200,
    "catalog has products": (r) => r.body && r.body.includes("products"),
  });

  sleep(0.5);
}

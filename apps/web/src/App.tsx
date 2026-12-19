import { Suspense, lazy } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { PWARegister } from "@/components/pwa-register";
import { AppRouteFallback } from "@/components/ui/mobile-skeleton";

const HomePage = lazy(() => import("@/pages/home-page"));
const LoginPage = lazy(() => import("@/pages/login-page"));
const CustomerOutletPage = lazy(() => import("@/pages/customer-outlet-page"));
const OrderTrackerPage = lazy(() => import("@/pages/order-tracker-page"));
const QueueDisplayPage = lazy(() => import("@/pages/queue-display-page"));
const NotFoundPage = lazy(() => import("@/pages/not-found-page"));

const WaiterPortal = lazy(() =>
  import("@/components/waiter/waiter-portal-client").then((m) => ({
    default: m.WaiterPortalClient,
  }))
);
const POSTerminal = lazy(() =>
  import("@/components/pos/pos-terminal-client").then((m) => ({
    default: m.POSTerminalClient,
  }))
);
const KDSBoard = lazy(() =>
  import("@/components/kds/kds-board-client").then((m) => ({
    default: m.KDSBoardClient,
  }))
);
const AdminDashboard = lazy(() =>
  import("@/components/admin/admin-dashboard-client").then((m) => ({
    default: m.AdminDashboardClient,
  }))
);
const VendorPortal = lazy(() =>
  import("@/components/vendor/vendor-portal-client").then((m) => ({
    default: m.VendorPortalClient,
  }))
);
const SuperadminDashboard = lazy(() =>
  import("@/components/superadmin/superadmin-dashboard-client").then((m) => ({
    default: m.SuperadminDashboardClient,
  }))
);

export function App() {
  return (
    <BrowserRouter>
      <PWARegister />
      <Suspense fallback={<AppRouteFallback />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={<LoginPage />} />

          {/* Customer Mobile PWA Routes */}
          <Route path="/o/:slug" element={<CustomerOutletPage />} />
          <Route
            path="/o/:slug/pickup"
            element={<CustomerOutletPage forcePickup />}
          />
          <Route
            path="/o/:slug/orders/:orderNumber"
            element={<OrderTrackerPage />}
          />

          {/* Staff Operational Portals */}
          <Route path="/waiter" element={<WaiterPortal />} />
          <Route path="/pos" element={<POSTerminal />} />
          <Route path="/kds" element={<KDSBoard />} />
          <Route
            path="/kds/queue"
            element={<Navigate to="/kds/queue/kedai-nusantara" replace />}
          />
          <Route path="/kds/queue/:slug" element={<QueueDisplayPage />} />
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="/vendor" element={<VendorPortal />} />
          <Route path="/superadmin" element={<SuperadminDashboard />} />

          {/* Fallback */}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}

export default App;

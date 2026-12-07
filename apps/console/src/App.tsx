import { Suspense, lazy, type ReactNode } from 'react';
import { BrowserRouter as Router, Navigate, Route, Routes, useLocation } from 'react-router-dom';

import { Shell } from './components/layout';
import { CenteredSpinner } from './components/ui';
import { useAuth } from './lib/auth';
// Every screen behind the sign-in is code-split: the login form must not ship
// the entire console (chart.js, tables, admin tooling) before it can render.
const AdminQueuePage = lazy(() =>
  import('./features/admin/AdminQueuePage').then((m) => ({ default: m.AdminQueuePage })),
);
const AdminOverviewPage = lazy(() =>
  import('./features/admin/AdminOverviewPage').then((m) => ({ default: m.AdminOverviewPage })),
);
const AdminBillingPage = lazy(() =>
  import('./features/admin/billing/AdminBillingPage').then((m) => ({
    default: m.AdminBillingPage,
  })),
);
const AdminRevenuePage = lazy(() =>
  import('./features/admin/revenue/AdminRevenuePage').then((m) => ({
    default: m.AdminRevenuePage,
  })),
);
const AdminClientsPage = lazy(() =>
  import('./features/admin/AdminClientsPage').then((m) => ({ default: m.AdminClientsPage })),
);
const AdminSettingsPage = lazy(() =>
  import('./features/admin/AdminSettingsPage').then((m) => ({ default: m.AdminSettingsPage })),
);
const AdminTenantDetailPage = lazy(() =>
  import('./features/admin/AdminTenantDetailPage').then((m) => ({
    default: m.AdminTenantDetailPage,
  })),
);
import { AuthPage } from './features/auth/AuthPage';
import { ForgotPasswordPage } from './features/auth/ForgotPasswordPage';
import { RegisterPage } from './features/auth/RegisterPage';
import { VerifyOtpPage } from './features/auth/VerifyOtpPage';
import { PendingPage } from './features/auth/PendingPage';

const ClientsPage = lazy(() =>
  import('./features/clients/ClientsPage').then((m) => ({ default: m.ClientsPage })),
);
const ClientDetailPage = lazy(() =>
  import('./features/clients/ClientDetailPage').then((m) => ({ default: m.ClientDetailPage })),
);
const InvitesPage = lazy(() =>
  import('./features/clients/InvitesPage').then((m) => ({ default: m.InvitesPage })),
);
const InviteDetailPage = lazy(() =>
  import('./features/clients/InviteDetailPage').then((m) => ({ default: m.InviteDetailPage })),
);
const NotificationsPage = lazy(() =>
  import('./features/notifications/NotificationsPage').then((m) => ({
    default: m.NotificationsPage,
  })),
);
const DashboardPage = lazy(() =>
  import('./features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const LoanDetailPage = lazy(() =>
  import('./features/loans/LoanDetailPage').then((m) => ({ default: m.LoanDetailPage })),
);
const LoansPage = lazy(() =>
  import('./features/loans/LoansPage').then((m) => ({ default: m.LoansPage })),
);
const WalletPage = lazy(() =>
  import('./features/wallet/WalletPage').then((m) => ({ default: m.WalletPage })),
);
const ProductFormPage = lazy(() =>
  import('./features/products/ProductFormPage').then((m) => ({ default: m.ProductFormPage })),
);
const ProductsPage = lazy(() =>
  import('./features/products/ProductsPage').then((m) => ({ default: m.ProductsPage })),
);
const ReportsPage = lazy(() =>
  import('./features/reports/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const RequestReviewPage = lazy(() =>
  import('./features/requests/RequestReviewPage').then((m) => ({ default: m.RequestReviewPage })),
);
const RequestsPage = lazy(() =>
  import('./features/requests/RequestsPage').then((m) => ({ default: m.RequestsPage })),
);
const SettingsPage = lazy(() =>
  import('./features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);
const StaffPage = lazy(() =>
  import('./features/staff/StaffPage').then((m) => ({ default: m.StaffPage })),
);
const AuditPage = lazy(() =>
  import('./features/admin/AuditPage').then((m) => ({ default: m.AuditPage })),
);
const AuditDetailPage = lazy(() =>
  import('./features/admin/AuditDetailPage').then((m) => ({ default: m.AuditDetailPage })),
);
const LenderAuditPage = lazy(() =>
  import('./features/audit/LenderAuditPage').then((m) => ({ default: m.LenderAuditPage })),
);
const TrailPage = lazy(() =>
  import('./features/trail/TrailPage').then((m) => ({ default: m.TrailPage })),
);
const AdminTrailPage = lazy(() =>
  import('./features/trail/TrailPage').then((m) => ({ default: m.AdminTrailPage })),
);
const TrailDetailPage = lazy(() =>
  import('./features/trail/TrailDetailPage').then((m) => ({ default: m.TrailDetailPage })),
);
const AdminTrailDetailPage = lazy(() =>
  import('./features/trail/TrailDetailPage').then((m) => ({ default: m.AdminTrailDetailPage })),
);
const LenderAuditDetailPage = lazy(() =>
  import('./features/audit/LenderAuditDetailPage').then((m) => ({
    default: m.LenderAuditDetailPage,
  })),
);
const UserProfilePage = lazy(() =>
  import('./features/profile/UserProfilePage').then((m) => ({ default: m.UserProfilePage })),
);

/** Sends each role to the landing screen it actually has. */
function Home() {
  const { user } = useAuth();
  if (user?.role === 'platform_admin') return <Navigate to="/admin" replace />;
  if (user?.role === 'client') return <Navigate to="/login" replace />;
  return <Navigate to="/dashboard" replace />;
}

/**
 * `/verify` was the old address of the verification status screen. The screen
 * now lives at `/status`, which reads as what it is — a place to check where
 * the application stands, not a step in the sign-up form. Keeping the alias
 * means an old bookmark or a link already sent to a lender still lands here,
 * with the one-time upload notice that sign-up forwards intact.
 */
function VerifyAlias() {
  const location = useLocation();
  return <Navigate to="/status" replace state={location.state} />;
}

/** Pending tenants may only reach the verification status screen. */
function RequireTenant({ children }: { children: ReactNode }) {
  const { user, tenant } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (user.role === 'platform_admin') return <Navigate to="/admin" replace />;
  if (tenant && tenant.status !== 'active') {
    return <Navigate to="/status" replace />;
  }
  return <>{children}</>;
}

function Guard({ children }: { children: ReactNode }) {
  return (
    <RequireTenant>
      <>{children}</>
    </RequireTenant>
  );
}

/**
 * Platform-admin only.
 *
 * The `/admin/*` routes used to rely on nav-hiding alone: a tenant owner who
 * typed the URL reached admin screens and only a 403 stopped them. The API
 * still guards every endpoint, but the console should not offer the screen.
 */
function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== 'platform_admin') return <Home />;
  return <>{children}</>;
}

function AdminGuard({ children }: { children: ReactNode }) {
  return (
    <RequireAdmin>
      <>{children}</>
    </RequireAdmin>
  );
}

export default function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center">
        <CenteredSpinner />
      </div>
    );
  }

  return (
    <Router>
      <Suspense
        fallback={
          <div className="flex min-h-[100dvh] items-center justify-center">
            <CenteredSpinner />
          </div>
        }
      >
        <Routes>
          <Route path="/login" element={user ? <Home /> : <AuthPage />} />
          <Route path="/register" element={user ? <Home /> : <RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/verify-otp" element={user ? <Home /> : <VerifyOtpPage />} />

          <Route element={user ? <Shell /> : <Navigate to="/login" replace />}>
            <Route
              path="/dashboard"
              element={
                <Guard>
                  <DashboardPage />
                </Guard>
              }
            />
            <Route
              path="/clients"
              element={
                <Guard>
                  <ClientsPage />
                </Guard>
              }
            />
            <Route
              path="/clients/:id"
              element={
                <Guard>
                  <ClientDetailPage />
                </Guard>
              }
            />
            <Route
              path="/invites"
              element={
                <Guard>
                  <InvitesPage />
                </Guard>
              }
            />
            <Route
              path="/invites/:id"
              element={
                <Guard>
                  <InviteDetailPage />
                </Guard>
              }
            />
            <Route
              path="/notifications"
              element={
                <Guard>
                  <NotificationsPage />
                </Guard>
              }
            />
            <Route
              path="/requests"
              element={
                <Guard>
                  <RequestsPage />
                </Guard>
              }
            />
            <Route
              path="/requests/:id"
              element={
                <Guard>
                  <RequestReviewPage />
                </Guard>
              }
            />
            <Route
              path="/loans"
              element={
                <Guard>
                  <LoansPage />
                </Guard>
              }
            />
            <Route
              path="/loans/:id"
              element={
                <Guard>
                  <LoanDetailPage />
                </Guard>
              }
            />
            <Route
              path="/wallet"
              element={
                <Guard>
                  <WalletPage />
                </Guard>
              }
            />
            <Route
              path="/reports"
              element={
                <Guard>
                  <ReportsPage />
                </Guard>
              }
            />
            <Route
              path="/products"
              element={
                <Guard>
                  <ProductsPage />
                </Guard>
              }
            />
            <Route
              path="/products/new"
              element={
                <Guard>
                  <ProductFormPage />
                </Guard>
              }
            />
            <Route
              path="/products/:id"
              element={
                <Guard>
                  <ProductFormPage />
                </Guard>
              }
            />
            <Route
              path="/staff"
              element={
                <Guard>
                  <StaffPage />
                </Guard>
              }
            />
            <Route
              path="/settings"
              element={
                <Guard>
                  <SettingsPage />
                </Guard>
              }
            />
            <Route path="/status" element={<PendingPage />} />
            <Route path="/verify" element={<VerifyAlias />} />
            <Route
              path="/admin"
              element={
                <AdminGuard>
                  <AdminOverviewPage />
                </AdminGuard>
              }
            />
            <Route
              path="/admin/queue"
              element={
                <AdminGuard>
                  <AdminQueuePage />
                </AdminGuard>
              }
            />
            <Route
              path="/admin/revenue"
              element={
                <AdminGuard>
                  <AdminRevenuePage />
                </AdminGuard>
              }
            />
            <Route
              path="/admin/billing"
              element={
                <AdminGuard>
                  <AdminBillingPage />
                </AdminGuard>
              }
            />
            <Route
              path="/admin/settings"
              element={
                <AdminGuard>
                  <AdminSettingsPage />
                </AdminGuard>
              }
            />
            <Route
              path="/admin/tenants/:id"
              element={
                <AdminGuard>
                  <AdminTenantDetailPage />
                </AdminGuard>
              }
            />
            <Route
              path="/admin/borrowers"
              element={
                <AdminGuard>
                  <AdminClientsPage />
                </AdminGuard>
              }
            />
            <Route
              path="/admin/audit"
              element={
                <AdminGuard>
                  <AuditPage />
                </AdminGuard>
              }
            />
            <Route path="/admin/profile" element={<UserProfilePage />} />
            <Route
              path="/admin/audit/:id"
              element={
                <AdminGuard>
                  <AuditDetailPage />
                </AdminGuard>
              }
            />
            <Route
              path="/audit"
              element={
                <Guard>
                  <LenderAuditPage />
                </Guard>
              }
            />
            <Route
              path="/audit/:id"
              element={
                <Guard>
                  <LenderAuditDetailPage />
                </Guard>
              }
            />
            {/* The append-only business trail, separate from the audit log above. */}
            <Route
              path="/trail"
              element={
                <Guard>
                  <TrailPage />
                </Guard>
              }
            />
            <Route
              path="/trail/:id"
              element={
                <Guard>
                  <TrailDetailPage />
                </Guard>
              }
            />
            <Route
              path="/admin/trail"
              element={
                <AdminGuard>
                  <AdminTrailPage />
                </AdminGuard>
              }
            />
            <Route
              path="/admin/trail/:id"
              element={
                <AdminGuard>
                  <AdminTrailDetailPage />
                </AdminGuard>
              }
            />
            <Route path="*" element={<Home />} />
          </Route>
        </Routes>
      </Suspense>
    </Router>
  );
}

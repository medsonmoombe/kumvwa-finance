import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import { api, apiError, bootRefresh, setTokens } from './api';

export type UserRole = 'platform_admin' | 'tenant_owner' | 'tenant_staff' | 'client';

export type TenantStatus = 'pending_verification' | 'active' | 'rejected' | 'suspended';

export interface SessionUser {
  userId: string;
  displayName: string;
  phone: string;
  role: UserRole;
  profileImageUrl?: string | null;
}

export interface TenantBozFile {
  id: string;
  kind: string;
  mime: string;
  size: number;
  createdAt: string;
}

export interface TenantInfo {
  id: string;
  name: string;
  type: string;
  status: TenantStatus;
  verificationNote: string | null;
  bozSubmittedAt: string | null;
  bozFile: TenantBozFile | null;
  createdAt: string;
  logoUrl?: string | null;
}

interface AuthState {
  user: SessionUser | null;
  tenant: TenantInfo | null;
  loading: boolean;
  /**
   * Mirrors the API's `otpFlow` flag. When false, console sign-in completes on
   * credentials alone, no OTP screen, no 2FA copy. Fetched from the API so a
   * deploy can flip it without rebuilding the console.
   */
  otpFlowEnabled: boolean;
  loginStage1: (
    email: string,
    password: string,
  ) => Promise<{ needs2fa: boolean; error?: string; devCode?: string }>;
  loginStage2: (code: string, rememberDevice: boolean) => Promise<string | null>;
  refreshSession: () => Promise<void>;
  logout: () => Promise<void>;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [tenant, setTenant] = useState<TenantInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [preToken, setPreToken] = useState<string | null>(null);
  // Optimistic default: assume 2FA is on until the API says otherwise, so we
  // never silently downgrade security if the config call fails.
  const [otpFlowEnabled, setOtpFlowEnabled] = useState(true);

  const refreshSession = useCallback(async () => {
    try {
      const me = await api.get<SessionUser>('/auth/me');
      // Only lenders have a tenant record; platform admins do not.
      let nextTenant: TenantInfo | null = null;
      if (me.data.role === 'tenant_owner' || me.data.role === 'tenant_staff') {
        // Both are independent reads; running them together halves the boot
        // round trips (and every verification-screen poll after it).
        const [t, branding] = await Promise.all([
          api.get<TenantInfo>('/tenants/me'),
          api
            .get<{ logoUrl: string | null }>('/tenants/me/branding')
            .then((r) => r.data)
            .catch(() => null),
        ]);
        nextTenant = { ...t.data, logoUrl: branding?.logoUrl ?? null };
      }
      // Commit both in one render. Setting the user first exposed a window
      // where the router saw a lender with no tenant record yet, let them into
      // /dashboard and then bounced them to the status page, the flash of
      // dashboard a newly registered lender reported.
      setUser(me.data);
      setTenant(nextTenant);
    } catch {
      setUser(null);
      setTenant(null);
    }
  }, []);

  useEffect(() => {
    void (async () => {
      if (await bootRefresh()) await refreshSession();
      setLoading(false);
    })();
  }, [refreshSession]);

  // Public flag, readable before authentication so the login screen can
  // decide whether to render any 2FA UI at all.
  useEffect(() => {
    void (async () => {
      try {
        const cfg = await api.get<{ otpFlow: 'enabled' | 'disabled' }>('/auth/console/config');
        setOtpFlowEnabled(cfg.data.otpFlow !== 'disabled');
      } catch {
        // Keep the safe default when the API is unreachable.
      }
    })();
  }, []);

  const loginStage1 = useCallback(
    async (email: string, password: string) => {
      try {
        const res = await api.post<{
          accessToken: string;
          refreshToken: string;
          stage?: '2fa';
          preToken?: string;
          devCode?: string;
        }>('/auth/console/login', { email, password }, {});
        if (res.data.stage === '2fa' && res.data.preToken) {
          setPreToken(res.data.preToken);
          return { needs2fa: true, devCode: res.data.devCode };
        }
        setTokens(res.data.accessToken);
        await refreshSession();
        return { needs2fa: false };
      } catch (e) {
        return { needs2fa: false, error: apiError(e) };
      }
    },
    [refreshSession],
  );

  const loginStage2 = useCallback(
    async (code: string, rememberDevice: boolean): Promise<string | null> => {
      if (!preToken) return 'Your sign-in session expired. Start again.';
      try {
        const res = await api.post<{ accessToken: string }>('/auth/console/verify-2fa', {
          preToken,
          code,
          rememberDevice,
        });
        // The refresh + trusted-device tokens arrive as httpOnly cookies.
        setTokens(res.data.accessToken);
        setPreToken(null);
        await refreshSession();
        return null;
      } catch (e) {
        return apiError(e);
      }
    },
    [preToken, refreshSession],
  );

  const logout = useCallback(async () => {
    try {
      // Cookie-based: the API revokes the session and clears both cookies.
      await api.post('/auth/logout', {});
    } catch {
      // Local teardown must happen even if the server call fails.
    } finally {
      setTokens(null);
      setUser(null);
      setTenant(null);
    }
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      tenant,
      loading,
      otpFlowEnabled,
      loginStage1,
      loginStage2,
      refreshSession,
      logout,
    }),
    [user, tenant, loading, otpFlowEnabled, loginStage1, loginStage2, refreshSession, logout],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside an AuthProvider');
  return v;
}

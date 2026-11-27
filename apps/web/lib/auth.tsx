"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, onAuthProblem, type Me, type Role } from "./api";

/** Mirrors the API's permission levels (apps/api/src/services/auth.ts). */
export type Permission = "read" | "write" | "manage";
const ALLOWED: Record<Permission, Role[]> = {
  read: ["owner", "admin", "user", "guest"],
  write: ["owner", "admin", "user"],
  manage: ["owner", "admin"],
};

export const ROLE_LABEL: Record<Role, string> = { owner: "Owner", admin: "Admin", user: "User", guest: "Guest" };

/** Which pages each role may open; the API enforces the same rules. */
export const PAGE_ACCESS: { prefix: string; permission: Permission; guestAllowed: boolean }[] = [
  { prefix: "/users", permission: "manage", guestAllowed: false },
  { prefix: "/transactions/new", permission: "write", guestAllowed: false },
  { prefix: "/stores", permission: "read", guestAllowed: false },
  { prefix: "/applications", permission: "read", guestAllowed: false },
  { prefix: "/participants", permission: "read", guestAllowed: false },
  { prefix: "/transactions", permission: "read", guestAllowed: true },
];

interface AuthState {
  me: Me | null;
  loading: boolean;
  role: Role | null;
  can: (permission: Permission) => boolean;
  canOpen: (path: string) => boolean;
  refresh: () => Promise<Me | null>;
  setMe: (me: Me | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  const refresh = useCallback(async () => {
    try {
      const m = await api.me();
      setMe(m);
      return m;
    } catch {
      setMe(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // any 401 → back to login; NO_GROUP → group picker
  useEffect(() => {
    onAuthProblem((reason) => {
      if (reason === "unauthorized") {
        setMe(null);
        if (!["/login", "/register"].some((p) => window.location.pathname.startsWith(p))) router.replace(`/login?next=${encodeURIComponent(window.location.pathname)}`);
      } else if (!window.location.pathname.startsWith("/groups")) {
        router.replace("/groups");
      }
    });
    return () => onAuthProblem(null);
  }, [router]);

  const role = me?.activeGroup?.role ?? null;
  const can = useCallback((p: Permission) => !!role && ALLOWED[p].includes(role), [role]);
  const canOpen = useCallback(
    (path: string) => {
      if (!role) return false;
      const rule = PAGE_ACCESS.find((r) => path === r.prefix || path.startsWith(`${r.prefix}/`));
      if (!rule) return true; // dashboard, account, groups
      if (role === "guest" && !rule.guestAllowed) return false;
      return ALLOWED[rule.permission].includes(role);
    },
    [role],
  );

  const logout = useCallback(async () => {
    await api.logout().catch(() => undefined);
    setMe(null);
    router.replace("/login");
  }, [router]);

  return (
    <AuthContext.Provider value={{ me, loading, role, can, canOpen, refresh, setMe, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}

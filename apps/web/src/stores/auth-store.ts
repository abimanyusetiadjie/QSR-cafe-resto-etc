"use client";

import { create } from "zustand";
import { logoutStaff, registerAuthRefreshBridge } from "@/lib/api";
import { tokenPairSchema, type TokenPair, type UserProfile } from "@/lib/schemas";

const AUTH_STORAGE_KEY = "qsr_staff_session_v1";

interface AuthState {
  accessToken: string | null;
  refreshToken: string | null;
  user: UserProfile | null;
  hydrated: boolean;
  hydrate: () => void;
  setSession: (pair: TokenPair) => void;
  clearSession: () => void;
  logoutAndRevoke: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  accessToken: null,
  refreshToken: null,
  user: null,
  hydrated: false,

  hydrate: () => {
    if (typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) {
        set({ hydrated: true });
        return;
      }
      const parsed = tokenPairSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        set({
          accessToken: parsed.data.access_token,
          refreshToken: parsed.data.refresh_token,
          user: parsed.data.user,
          hydrated: true,
        });
      } else {
        window.localStorage.removeItem(AUTH_STORAGE_KEY);
        set({ hydrated: true });
      }
    } catch {
      set({ hydrated: true });
    }
  },

  setSession: (pair) => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(pair));
      } catch {
        // Ignore storage errors.
      }
    }
    set({
      accessToken: pair.access_token,
      refreshToken: pair.refresh_token,
      user: pair.user,
      hydrated: true,
    });
  },

  clearSession: () => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(AUTH_STORAGE_KEY);
      } catch {
        // Ignore storage errors.
      }
    }
    set({
      accessToken: null,
      refreshToken: null,
      user: null,
      hydrated: true,
    });
  },

  logoutAndRevoke: async () => {
    const { accessToken, refreshToken, clearSession } = get();
    if (accessToken && refreshToken) {
      await logoutStaff(accessToken, refreshToken);
    }
    clearSession();
  },
}));

if (typeof window !== "undefined") {
  registerAuthRefreshBridge({
    getRefreshToken: () => useAuthStore.getState().refreshToken,
    onSessionRefreshed: (pair) => useAuthStore.getState().setSession(pair),
    onSessionExpired: () => useAuthStore.getState().clearSession(),
  });
}

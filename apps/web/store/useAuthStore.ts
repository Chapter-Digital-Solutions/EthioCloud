import { create } from 'zustand';
import { api, clearClientSessionStorage } from '../lib/api';

export interface AuthUser {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
}

interface AuthState {
  user: AuthUser | null;
  hydrate: () => AuthUser | null;
  setAuth: (user: AuthUser) => void;
  logout: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,

  hydrate: () => {
    if (typeof window === 'undefined') return null;
    try {
      const raw = localStorage.getItem('user');
      if (!raw) {
        set({ user: null });
        return null;
      }
      const parsed = JSON.parse(raw) as AuthUser;
      set({ user: parsed });
      return parsed;
    } catch {
      set({ user: null });
      return null;
    }
  },

  setAuth: (user) => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('user', JSON.stringify(user));
    }
    set({ user });
  },

  logout: async () => {
    try {
      await api.post('/auth/logout', {});
    } catch {
      // always clear local session even if token already expired
    }
    clearClientSessionStorage();
    set({ user: null });
  },
}));

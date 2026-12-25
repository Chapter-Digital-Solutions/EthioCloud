import axios from 'axios';

const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1';

export const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

export function getApiErrorMessage(
  err: unknown,
  fallback = 'Request failed. Please try again.',
): string {
  const axiosErr = err as {
    code?: string;
    message?: string;
    response?: { data?: { message?: string | string[] } };
  };
  const apiMsg = axiosErr?.response?.data?.message;
  if (Array.isArray(apiMsg) && apiMsg.length > 0) return apiMsg.join(', ');
  if (typeof apiMsg === 'string' && apiMsg.trim()) return apiMsg;
  if (
    axiosErr?.code === 'ERR_NETWORK' ||
    axiosErr?.message === 'Network Error'
  ) {
    return `Unable to reach Semay API (${API_BASE_URL}). Please ensure the backend server is running.`;
  }
  return axiosErr?.message || fallback;
}

export function clearClientSessionStorage() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('user');
  localStorage.removeItem('semay_org_id');
  localStorage.removeItem('semay_org_role');
  localStorage.removeItem('semay_session_only');
  try {
    sessionStorage.removeItem('semay_shell_cache');
    sessionStorage.removeItem('semay_session_only');
  } catch {}
}

let refreshPromise: Promise<void> | null = null;

function refreshAccessSession(): Promise<void> {
  if (!refreshPromise) {
    refreshPromise = axios
      .post(`${API_BASE_URL}/auth/refresh`, {}, { withCredentials: true })
      .then(() => undefined)
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

api.interceptors.request.use((config) => {
  if (typeof window !== 'undefined') {
    const orgId = localStorage.getItem('semay_org_id');
    if (orgId) {
      config.headers = config.headers || {};
      config.headers['x-organization-id'] = orgId;
    }
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const originalRequest = error.config;
    const reqUrl: string = originalRequest?.url || '';
    const isAuthEndpoint =
      reqUrl.includes('/auth/refresh') ||
      reqUrl.includes('/auth/login') ||
      reqUrl.includes('/auth/register');

    if (
      typeof window !== 'undefined' &&
      error.response?.status === 401 &&
      originalRequest &&
      !originalRequest._retry &&
      !isAuthEndpoint
    ) {
      originalRequest._retry = true;
      try {
        await refreshAccessSession();
        return api(originalRequest);
      } catch (refreshError) {
        clearClientSessionStorage();
        if (window.location.pathname !== '/login') {
          window.location.href = '/login';
        }
        return Promise.reject(refreshError);
      }
    }
    return Promise.reject(error);
  },
);

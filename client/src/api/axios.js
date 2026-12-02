import axios from 'axios';

const AUTH_TOKEN_STORAGE_KEY = 'nestrivo_access_token';

const readSessionStorage = () => {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
};

export const getAuthToken = () => {
  const storage = readSessionStorage();
  return storage ? storage.getItem(AUTH_TOKEN_STORAGE_KEY) : null;
};

export const setAuthToken = (token) => {
  const storage = readSessionStorage();
  if (!storage) return;
  if (token) {
    storage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
  } else {
    storage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  }
};

export const clearAuthToken = () => {
  const storage = readSessionStorage();
  storage?.removeItem(AUTH_TOKEN_STORAGE_KEY);
};

const attachAuthorizationHeader = (headers, token) => {
  const targetHeaders = headers || {};
  if (typeof targetHeaders.set === 'function') {
    if (!targetHeaders.get?.('Authorization')) {
      targetHeaders.set('Authorization', `Bearer ${token}`);
    }
  } else if (!targetHeaders.Authorization && !targetHeaders.authorization) {
    targetHeaders.Authorization = `Bearer ${token}`;
  }
  return targetHeaders;
};

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '/api',
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const token = getAuthToken();
  if (token) {
    config.headers = attachAuthorizationHeader(config.headers, token);
  }
  return config;
});

// Response interceptor for 401 handling
api.interceptors.response.use(
  response => response,
  async error => {
    const originalRequest = error.config;
    const isAuthEndpoint = /\/auth\/(?:login|refresh)(?:$|\?)/.test(originalRequest?.url || '');
    if (error.response?.status === 401 && originalRequest && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true;
      try {
        const refreshRes = await api.post('/auth/refresh');
        const nextAccessToken = refreshRes?.data?.accessToken;
        if (nextAccessToken) {
          setAuthToken(nextAccessToken);
          originalRequest.headers = originalRequest.headers || {};
          if (typeof originalRequest.headers.set === 'function') {
            originalRequest.headers.set('Authorization', `Bearer ${nextAccessToken}`);
          } else {
            originalRequest.headers.Authorization = `Bearer ${nextAccessToken}`;
          }
        }
        // Update cookie is handled by server; retry original request with refreshed credentials
        return api(originalRequest);
      } catch (refreshError) {
        clearAuthToken();
        // If refresh fails, redirect to login via context could be handled elsewhere
        return Promise.reject(refreshError);
      }
    }
    return Promise.reject(error);
  }
);

export default api;

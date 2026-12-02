import React, { createContext, useState, useEffect } from 'react';
import api, { clearAuthToken, setAuthToken } from '../api/axios';
import { toast } from 'react-hot-toast';

export const AuthContext = createContext();

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = async () => {
    const res = await api.get('/auth/me');
    setUser(res.data.data);
    return res.data.data;
  };

  useEffect(() => {
    const fetchMe = async () => {
      try {
        await refreshUser();
      } catch (err) {
        if (err?.response?.status === 401 || err?.response?.status === 403) {
          clearAuthToken?.();
        }
        setUser(null);
      } finally {
        setLoading(false);
      }
    };
    fetchMe();
  }, []);

  const login = async (email, password, captchaToken) => {
    try {
      const res = await api.post('/auth/login', { email, password, captchaToken });
      const accessToken = res?.data?.data?.accessToken;
      if (accessToken) {
        setAuthToken?.(accessToken);
      }
      if (res?.data?.data?.user) {
        setUser(res.data.data.user);
      } else {
        await refreshUser();
      }
      toast.success('Logged in');
    } catch (err) {
      toast.error(err.response?.data?.message || 'Login failed');
      throw err;
    }
  };

  const register = async (data) => {
    try {
      const response = await api.post('/auth/register', data);
      const emailStatus = response.data.verificationEmailStatus;
      const message = emailStatus === 'sent'
        ? 'Account created. Check your email to verify before logging in.'
        : emailStatus === 'queued'
          ? 'Account created. Verification email is queued for delivery.'
          : 'Account created, but email is unavailable. Use Resend verification email after it is configured.';
      toast.success(message);
      return response.data;
    } catch (err) {
      toast.error(err.response?.data?.message || 'Registration failed');
      throw err;
    }
  };

  const logout = async () => {
    try {
      await api.post('/auth/logout');
      clearAuthToken?.();
      setUser(null);
      toast.success('Logged out');
    } catch (err) {
      if (err?.response?.status === 401 || err?.response?.status === 403) {
        clearAuthToken?.();
        setUser(null);
      }
      toast.error('Logout failed');
      throw err;
    }
  };

  return (
    <AuthContext.Provider value={{ user, loading, login, register, logout, refreshUser, setUser }}>
      {children}
    </AuthContext.Provider>
  );
};

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import api, { clearAuthToken, getAuthToken, setAuthToken } from '../api/axios';

const defaultAdapter = api.defaults.adapter;

describe('axios Bearer token persistence and refresh handling', () => {
  beforeEach(() => {
    clearAuthToken();
  });

  afterEach(() => {
    api.defaults.adapter = defaultAdapter;
    clearAuthToken();
  });

  it('attaches stored Bearer tokens to outgoing requests and clears on clearAuthToken', async () => {
    setAuthToken('jwt-initial');
    expect(getAuthToken()).toBe('jwt-initial');

    let seenAuthHeader = null;
    api.defaults.adapter = async (config) => {
      seenAuthHeader = config.headers?.Authorization || config.headers?.get?.('Authorization');
      return {
        data: { success: true },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    await api.get('/auth/me');
    expect(seenAuthHeader).toBe('Bearer jwt-initial');

    clearAuthToken();
    expect(getAuthToken()).toBeNull();
  });

  it('updates stored access token on refresh and clears it when refresh fails', async () => {
    setAuthToken('jwt-expired');
    const seenHeaders = [];

    api.defaults.adapter = async (config) => {
      const auth = config.headers?.Authorization || config.headers?.get?.('Authorization');
      seenHeaders.push({ url: config.url, auth });

      if (config.url === '/auth/refresh') {
        return {
          data: { success: true, accessToken: 'jwt-refreshed' },
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };
      }

      if (auth === 'Bearer jwt-expired') {
        const err = new Error('Unauthorized');
        err.config = config;
        err.response = { status: 401, data: { message: 'Expired' }, headers: {}, config };
        throw err;
      }

      return {
        data: { success: true, data: { id: 'u1' } },
        status: 200,
        statusText: 'OK',
        headers: {},
        config,
      };
    };

    const res = await api.get('/auth/me');
    expect(res.data.data.id).toBe('u1');
    expect(getAuthToken()).toBe('jwt-refreshed');
    expect(seenHeaders.at(-1).auth).toBe('Bearer jwt-refreshed');

    api.defaults.adapter = async (config) => {
      const err = new Error('Unauthorized');
      err.config = config;
      err.response = { status: 401, data: { message: 'Invalid' }, headers: {}, config };
      throw err;
    };

    await expect(api.get('/auth/me')).rejects.toBeDefined();
    expect(getAuthToken()).toBeNull();
  });
});

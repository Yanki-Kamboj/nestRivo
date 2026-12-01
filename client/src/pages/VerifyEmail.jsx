import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import api from '../api/axios';

export default function VerifyEmail() {
  const location = useLocation();
  const queryToken = new URLSearchParams(location.search).get('token');
  const token = (location.hash.slice(1) || queryToken || '').trim();
  const verification = useQuery({
    queryKey: ['verifyEmail', token],
    queryFn: () => api.post('/auth/verify-email', { token }).then(response => response.data),
    enabled: Boolean(token),
    retry: false,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  return (
    <main className="auth-page">
      <section className="auth-content">
        <div className="login-card">
          <p className="eyebrow login-eyebrow">ACCOUNT SECURITY</p>
          <h1>Email verification</h1>
          {!token && <p className="login-intro" role="alert">This verification link is invalid.</p>}
          {token && verification.isLoading && <p className="login-intro">Verifying your email…</p>}
          {verification.isSuccess && <p className="login-intro" role="status">Your email is verified.</p>}
          {verification.isError && (
            <p className="login-intro" role="alert">
              {verification.error?.response?.data?.message || 'This verification link is invalid or expired.'}
            </p>
          )}
          {verification.isError && (
            <button
              className="sign-in-button"
              type="button"
              onClick={() => verification.refetch()}
              disabled={verification.isFetching}
            >
              {verification.isFetching ? 'Retrying…' : 'Try verifying again'}
            </button>
          )}
          {verification.isError && <p className="auth-switch"><Link to="/resend-verification">Request a new verification link</Link></p>}
          <p className="auth-switch"><Link to="/login">Continue to log in</Link></p>
        </div>
      </section>
    </main>
  );
}

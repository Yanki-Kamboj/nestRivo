import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { Eye, EyeOff } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../api/axios';
import { passwordSchema } from '../utils/passwordSchema';

const schema = z.object({
  password: passwordSchema,
  confirmPassword: z.string().min(1, 'Confirm your password'),
}).refine(data => data.password === data.confirmPassword, {
  path: ['confirmPassword'],
  message: 'Passwords do not match',
});

export default function ResetPassword() {
  const location = useLocation();
  const navigate = useNavigate();
  const queryToken = new URLSearchParams(location.search).get('token');
  const rawToken = (location.hash.slice(1) || queryToken || '').trim();
  let token = rawToken;
  try {
    token = decodeURIComponent(rawToken);
  } catch {
    token = rawToken;
  }
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState('');
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(schema),
  });

  const submit = async ({ password }) => {
    setServerError('');
    try {
      await api.post('/auth/reset-password', { token, newPassword: password });
      toast.success('Password reset. You can now log in.');
      navigate('/login', { replace: true });
    } catch (error) {
      const message = error.response?.data?.message || 'This reset link is invalid or expired';
      setServerError(message);
      toast.error(message);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-content">
        <div className="login-card">
          <p className="eyebrow login-eyebrow">ACCOUNT RECOVERY</p>
          <h1>Choose a new password</h1>
          {!token ? (
            <p className="login-intro" role="alert">This reset link is invalid or expired.</p>
          ) : (
            <form onSubmit={handleSubmit(submit)} noValidate>
              <div className="field-group">
                <label htmlFor="new-password">New password</label>
                <div className="password-field">
                  <input
                    id="new-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    maxLength={72}
                    placeholder="8+ characters with upper, lower, number & special"
                    {...register('password')}
                    aria-invalid={Boolean(errors.password)}
                  />
                  <button
                    className="password-toggle"
                    type="button"
                    onClick={() => setShowPassword(value => !value)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {errors.password && <p className="field-error">{errors.password.message}</p>}
              </div>
              <div className="field-group">
                <label htmlFor="confirm-password">Confirm password</label>
                <input id="confirm-password" type="password" autoComplete="new-password" placeholder="Enter your password again" {...register('confirmPassword')} aria-invalid={Boolean(errors.confirmPassword)} />
                {errors.confirmPassword && <p className="field-error">{errors.confirmPassword.message}</p>}
              </div>
              {serverError && <p className="field-error" role="alert">{serverError}</p>}
              <button className="sign-in-button" type="submit" disabled={isSubmitting}>
                {isSubmitting ? 'Updating…' : 'Update password'}
              </button>
            </form>
          )}
          <p className="auth-switch"><Link to="/forgot-password">Request another reset link</Link></p>
        </div>
      </section>
    </main>
  );
}

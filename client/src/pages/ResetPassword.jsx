import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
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
  const token = location.hash.slice(1);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm({
    resolver: zodResolver(schema),
  });

  const submit = async ({ password }) => {
    try {
      await api.post('/auth/reset-password', { token, newPassword: password });
      toast.success('Password reset. You can now log in.');
      navigate('/login', { replace: true });
    } catch (error) {
      toast.error(error.response?.data?.message || 'This reset link is invalid or expired');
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
                <input id="new-password" type="password" autoComplete="new-password" maxLength={72} {...register('password')} aria-invalid={Boolean(errors.password)} />
                {errors.password && <p className="field-error">{errors.password.message}</p>}
              </div>
              <div className="field-group">
                <label htmlFor="confirm-password">Confirm password</label>
                <input id="confirm-password" type="password" autoComplete="new-password" {...register('confirmPassword')} aria-invalid={Boolean(errors.confirmPassword)} />
                {errors.confirmPassword && <p className="field-error">{errors.confirmPassword.message}</p>}
              </div>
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

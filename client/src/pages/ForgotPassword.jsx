import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../api/axios';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const submit = async event => {
    event.preventDefault();
    const trimmed = email.trim();
    if (!trimmed) {
      setErrorMessage('Enter your email address');
      return;
    }
    setErrorMessage('');
    setIsSubmitting(true);
    try {
      await api.post('/auth/forgot-password', { email: trimmed });
      setSubmitted(true);
    } catch (error) {
      const message = error.response?.data?.message || 'Could not request a password reset';
      setErrorMessage(message);
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-content">
        <div className="login-card">
          <p className="eyebrow login-eyebrow">ACCOUNT RECOVERY</p>
          <h1>Reset your password</h1>
          {submitted ? (
            <p className="login-intro" role="status">
              If that email exists, reset instructions will be sent if email is available.
            </p>
          ) : (
            <>
              <p className="login-intro">Enter your account email and we’ll send a password reset link.</p>
              <form onSubmit={submit} noValidate>
                <div className="field-group">
                  <label htmlFor="reset-email">Email address</label>
                  <input
                    id="reset-email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    placeholder="you@example.com"
                    value={email}
                    onChange={event => {
                      setEmail(event.target.value);
                      if (errorMessage) setErrorMessage('');
                    }}
                    aria-invalid={Boolean(errorMessage)}
                    required
                  />
                  {errorMessage && <p className="field-error" role="alert">{errorMessage}</p>}
                </div>
                <button className="sign-in-button" type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Sending…' : 'Send reset link'}
                </button>
              </form>
            </>
          )}
          <p className="auth-switch"><Link to="/login">Back to log in</Link></p>
        </div>
      </section>
    </main>
  );
}

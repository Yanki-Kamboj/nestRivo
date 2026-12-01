import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../api/axios';

export default function ResendVerification() {
  const [email, setEmail] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const submit = async event => {
    event.preventDefault();
    setIsSubmitting(true);
    try {
      await api.post('/auth/resend-verification', { email });
      setSubmitted(true);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not request a verification email');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-content">
        <div className="login-card">
          <p className="eyebrow login-eyebrow">ACCOUNT SECURITY</p>
          <h1>Resend verification email</h1>
          {submitted ? (
            <p className="login-intro" role="status">
              If that account needs verification, a link will be sent when email is available.
            </p>
          ) : (
            <>
              <p className="login-intro">Enter your account email and we’ll send a new verification link if needed.</p>
              <form onSubmit={submit} noValidate>
                <div className="field-group">
                  <label htmlFor="verification-email">Email address</label>
                  <input
                    id="verification-email"
                    type="email"
                    autoComplete="email"
                    maxLength={254}
                    value={email}
                    onChange={event => setEmail(event.target.value)}
                    required
                  />
                </div>
                <button className="sign-in-button" type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Sending…' : 'Send verification link'}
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

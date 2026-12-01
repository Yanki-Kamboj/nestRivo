import { StrictMode } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import ForgotPassword from '../pages/ForgotPassword';
import ResetPassword from '../pages/ResetPassword';
import VerifyEmail from '../pages/VerifyEmail';
import api from '../api/axios';
import { renderWithProviders } from './renderWithProviders';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

vi.mock('../api/axios', () => ({
  default: { post: vi.fn() },
}));

vi.mock('react-hot-toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

describe('password recovery pages', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows the same generic forgot-password confirmation after success', async () => {
    api.post.mockResolvedValue({ data: { success: true } });
    const user = userEvent.setup();
    renderWithProviders(<ForgotPassword />, { route: '/forgot-password' });

    await user.type(screen.getByLabelText('Email address'), 'guest@example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset link' }));

    expect(api.post).toHaveBeenCalledWith('/auth/forgot-password', { email: 'guest@example.com' });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'If that email exists, reset instructions will be sent if email is available.',
    );
  });

  it('submits the token and validated new password', async () => {
    api.post.mockResolvedValue({ data: { success: true } });
    const user = userEvent.setup();
    const token = 'a'.repeat(64);
    render(
      <MemoryRouter initialEntries={[`/reset-password#${token}`]}>
        <Routes>
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/login" element={<p>Login page</p>} />
        </Routes>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('New password'), 'NewPassword9!');
    await user.type(screen.getByLabelText('Confirm password'), 'NewPassword9!');
    await user.click(screen.getByRole('button', { name: 'Update password' }));

    expect(api.post).toHaveBeenCalledWith('/auth/reset-password', {
      token,
      newPassword: 'NewPassword9!',
    });
    expect(await screen.findByText('Login page')).toBeInTheDocument();
  });

  it('supports reset tokens passed via query parameter', async () => {
    api.post.mockResolvedValue({ data: { success: true } });
    const user = userEvent.setup();
    const token = 'b'.repeat(64);
    render(
      <MemoryRouter initialEntries={[`/reset-password?token=${token}`]}>
        <Routes>
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route path="/login" element={<p>Login page</p>} />
        </Routes>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('New password'), 'NewPassword9!');
    await user.type(screen.getByLabelText('Confirm password'), 'NewPassword9!');
    await user.click(screen.getByRole('button', { name: 'Update password' }));

    expect(api.post).toHaveBeenCalledWith('/auth/reset-password', {
      token,
      newPassword: 'NewPassword9!',
    });
    expect(await screen.findByText('Login page')).toBeInTheDocument();
  });

  it('verifies email token once from query parameter without refetching even in StrictMode', async () => {
    api.post
      .mockResolvedValueOnce({ data: { success: true, message: 'Email verified' } })
      .mockRejectedValue(new Error('Token already consumed'));
    const token = 'c'.repeat(64);
    const queryClient = new QueryClient();
    render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={[`/verify-email?token=${token}`]}>
            <Routes>
              <Route path="/verify-email" element={<VerifyEmail />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      </StrictMode>,
    );

    expect(await screen.findByRole('status')).toHaveTextContent('Your email is verified.');
    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/auth/verify-email', { token });
  });
});

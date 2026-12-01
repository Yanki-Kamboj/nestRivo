import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import ResendVerification from '../pages/ResendVerification';
import api from '../api/axios';
import { renderWithProviders } from './renderWithProviders';

vi.mock('../api/axios', () => ({
  default: { post: vi.fn() },
}));

describe('resend verification form', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('submits the email and displays an enumeration-safe response', async () => {
    api.post.mockResolvedValue({
      data: { success: true, message: 'If that account needs verification, a link will be sent when email is available.' },
    });
    const user = userEvent.setup();
    renderWithProviders(<ResendVerification />, { route: '/resend-verification' });

    await user.type(screen.getByLabelText('Email address'), 'guest@example.com');
    await user.click(screen.getByRole('button', { name: 'Send verification link' }));

    expect(api.post).toHaveBeenCalledWith('/auth/resend-verification', { email: 'guest@example.com' });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'If that account needs verification, a link will be sent when email is available.',
    );
  });
});

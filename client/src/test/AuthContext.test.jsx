import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useContext } from 'react';
import { AuthProvider, AuthContext } from '../context/AuthContext';
import api from '../api/axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../api/axios', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

vi.mock('react-hot-toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

function AuthState() {
  const { user, loading, login, logout } = useContext(AuthContext);
  return (
    <div>
      <span>{loading ? 'Loading' : user?.name || 'Signed out'}</span>
      <button onClick={() => login('guest@example.com', 'Password9!', 'captcha-token')}>Log in</button>
      <button onClick={logout}>Log out</button>
    </div>
  );
}

describe('authentication state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('restores the user, logs in, and clears user state on logout', async () => {
    const account = { id: 'guest-1', name: 'Guest User' };
    api.get.mockResolvedValue({ data: { data: account } });
    api.post.mockResolvedValue({ data: { success: true } });

    render(
      <AuthProvider>
        <AuthState />
      </AuthProvider>,
    );

    expect(await screen.findByText('Guest User')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/auth/login', {
      email: 'guest@example.com',
      password: 'Password9!',
      captchaToken: 'captcha-token',
    }));

    fireEvent.click(screen.getByRole('button', { name: 'Log out' }));
    expect(await screen.findByText('Signed out')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/auth/logout');
  });
});

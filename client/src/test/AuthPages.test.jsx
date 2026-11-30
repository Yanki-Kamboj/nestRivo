import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Login from '../pages/Login';
import Signup from '../pages/Signup';
import { renderWithProviders } from './renderWithProviders';

vi.mock('../components/TurnstileWidget', () => ({
  default: ({ onToken }) => (
    <button type="button" onClick={() => onToken('test-captcha-token')}>
      Complete test CAPTCHA
    </button>
  ),
}));

describe('authentication forms', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('requires CAPTCHA before login and navigates to the requested protected page', async () => {
    const user = userEvent.setup();
    const login = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(<Login />, {
      route: '/login',
      locationState: { from: { pathname: '/dashboard/reservations' } },
      auth: { login },
      routes: [{ path: '/dashboard/reservations', element: <p>Reservation dashboard</p> }],
    });

    await user.type(screen.getByLabelText('Email address'), 'guest@example.com');
    await user.type(screen.getByLabelText('Password'), 'CorrectPassword9!');
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Complete the CAPTCHA verification')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Complete test CAPTCHA' }));
    await user.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('Reservation dashboard')).toBeInTheDocument();
    expect(login).toHaveBeenCalledWith(
      'guest@example.com',
      'CorrectPassword9!',
      'test-captcha-token',
    );
  });

  it('rejects invalid signup passwords and confirms the password before creating an account', async () => {
    const user = userEvent.setup();
    const register = vi.fn().mockResolvedValue(undefined);
    renderWithProviders(<Signup />, {
      route: '/signup',
      auth: { register },
      routes: [{ path: '/login', element: <p>Login page</p> }],
    });

    await user.type(screen.getByLabelText('Your name'), 'Guest User');
    await user.type(screen.getByLabelText('Email address'), 'guest@example.com');
    await user.type(screen.getByLabelText('Password'), 'lowercase9!');
    await user.type(screen.getByLabelText('Confirm password'), 'lowercase9!');
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText(/include an uppercase letter/i)).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();

    const password = screen.getByLabelText('Password');
    const confirmation = screen.getByLabelText('Confirm password');
    await user.clear(password);
    await user.type(password, 'SecureStay9!');
    await user.clear(confirmation);
    await user.type(confirmation, 'DifferentStay9!');
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();

    await user.clear(confirmation);
    await user.type(confirmation, 'SecureStay9!');
    await user.click(screen.getByRole('button', { name: /create account/i }));
    expect(await screen.findByText('Login page')).toBeInTheDocument();
    expect(register).toHaveBeenCalledWith({
      name: 'Guest User',
      email: 'guest@example.com',
      password: 'SecureStay9!',
    });
  });
});

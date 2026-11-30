import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import api from '../api/axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GuestReservations from '../pages/GuestReservations';
import HostDashboard from '../pages/HostDashboard';
import { renderWithProviders } from './renderWithProviders';

vi.mock('../api/axios', () => ({
  default: { get: vi.fn(), patch: vi.fn() },
}));

vi.mock('react-hot-toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock('../components/NotificationBell', () => ({ default: () => null }));
vi.mock('../components/DashboardSwitcher', () => ({ default: () => null }));

describe('guest and host reservations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('filters guest reservations by status and renders a failed-load state', async () => {
    api.get.mockResolvedValueOnce({
      data: {
        data: [
          { _id: 'pending-1', status: 'pending', totalPrice: 300, bookingReference: 'NR-PENDING' },
          { _id: 'cancelled-1', status: 'cancelled', totalPrice: 300, bookingReference: 'NR-CANCELLED' },
        ],
      },
    });
    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<GuestReservations />);

    expect(await screen.findByText(/NR-PENDING/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Cancelled' }));
    expect(screen.getByText(/NR-CANCELLED/)).toBeInTheDocument();
    expect(screen.queryByText(/NR-PENDING/)).not.toBeInTheDocument();
    unmount();

    api.get.mockRejectedValue(new Error('offline'));
    renderWithProviders(<GuestReservations />);
    expect(await screen.findByText('Could not load reservations.')).toBeInTheDocument();
  });

  it('confirms a pending host booking and refreshes the host booking list', async () => {
    const user = userEvent.setup();
    let status = 'pending';
    const booking = {
      _id: 'booking-1',
      status,
      totalPrice: 500,
      checkIn: '2030-07-10T00:00:00.000Z',
      checkOut: '2030-07-12T00:00:00.000Z',
      property: { title: 'Courtyard home', location: 'Jaipur', images: [] },
      guest: { name: 'Guest' },
      bookingReference: 'NR-HOST-1',
    };
    api.get.mockImplementation(url => {
      if (url === '/host/overview') return Promise.resolve({ data: { data: { analytics: {} } } });
      if (url === '/properties/mine') return Promise.resolve({ data: { data: [] } });
      if (url === '/host/bookings') return Promise.resolve({ data: { data: [{ ...booking, status }] } });
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
    api.patch.mockImplementation(async () => {
      status = 'confirmed';
      return { data: { success: true } };
    });
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    renderWithProviders(<HostDashboard />, {
      auth: { user: { id: 'host-1', name: 'Host User', roles: ['guest', 'host'] } },
    });

    expect(await screen.findByText('Courtyard home')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalledWith('/host/bookings/booking-1/status', {
      status: 'confirmed',
      reason: '',
    }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/host/bookings'));
  });
});

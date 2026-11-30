import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import api from '../api/axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PropertyDetails from '../pages/PropertyDetails';
import { renderWithProviders } from './renderWithProviders';

vi.mock('../api/axios', () => ({
  default: { get: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));

vi.mock('react-hot-toast', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const property = {
  _id: 'property-1',
  title: 'Garden apartment',
  description: 'A comfortable place to stay.',
  location: 'Jaipur',
  price: 2500,
  maxGuests: 3,
  host: { _id: 'host-1', name: 'Host' },
  images: [],
  amenities: [],
};

describe('property details and booking', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockImplementation(url => {
      if (url === '/properties/property-1') return Promise.resolve({ data: { data: property } });
      if (url === '/properties/property-1/reviews') return Promise.resolve({ data: { data: [] } });
      if (url === '/wishlist/property-1') return Promise.resolve({ data: { data: { saved: false } } });
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    });
  });

  it('submits the selected stay and navigates to guest reservations', async () => {
    const user = userEvent.setup();
    api.post.mockResolvedValue({ data: { success: true } });
    renderWithProviders(<PropertyDetails />, {
      route: '/properties/property-1',
      path: '/properties/:propertyId',
      auth: { user: { id: 'guest-1', phone: '+911234567890' } },
      routes: [{ path: '/dashboard/reservations', element: <p>Guest reservations</p> }],
    });

    expect(await screen.findByRole('heading', { name: 'Garden apartment' })).toBeInTheDocument();
    const today = new Date();
    const checkInDate = new Date(today.getTime() + 2 * 86400000).toISOString().slice(0, 10);
    const checkOutDate = new Date(today.getTime() + 4 * 86400000).toISOString().slice(0, 10);
    await user.type(screen.getByLabelText(/check in/i), checkInDate);
    await user.type(screen.getByLabelText(/check out/i), checkOutDate);
    await user.click(screen.getByRole('button', { name: /request to book/i }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/bookings', {
      propertyId: 'property-1',
      checkIn: checkInDate,
      checkOut: checkOutDate,
      guests: 1,
      guestPhone: '+911234567890',
    }));
    expect(await screen.findByText('Guest reservations')).toBeInTheDocument();
  });

  it('keeps wishlist actions available and calls the save endpoint', async () => {
    const user = userEvent.setup();
    renderWithProviders(<PropertyDetails />, {
      route: '/properties/property-1',
      path: '/properties/:propertyId',
      auth: { user: { id: 'guest-1' } },
    });
    api.post.mockResolvedValue({ data: { success: true } });

    await user.click(await screen.findByRole('button', { name: /save to wishlist/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/wishlist/property-1'));
  });
});

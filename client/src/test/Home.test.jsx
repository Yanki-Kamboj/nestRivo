import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import api from '../api/axios';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Home from '../pages/Home';
import { renderWithProviders } from './renderWithProviders';

vi.mock('../api/axios', () => ({
  default: { get: vi.fn() },
}));

describe('home discovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('searches properties by destination and shows the matching detail link', async () => {
    const user = userEvent.setup();
    api.get.mockImplementation((_url, { params }) => Promise.resolve({
      data: {
        data: [{
          _id: 'property-1',
          title: 'Jaipur Courtyard',
          location: 'Jaipur, Rajasthan',
          price: 2500,
          images: [],
        }],
        total: 1,
      },
    }));

    renderWithProviders(<Home />);
    expect(await screen.findByRole('heading', { name: 'Jaipur Courtyard' })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/destination/i), ' Jaipur ');
    await user.click(screen.getByRole('button', { name: /search homes/i }));
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/properties', {
      params: { limit: 12, destination: 'Jaipur' },
    }));
    expect(screen.getByRole('link', { name: /Jaipur Courtyard/i })).toHaveAttribute(
      'href',
      '/properties/property-1',
    );
  });

  it('hides the Join NEST RIVO prompt for signed-in users', async () => {
    api.get.mockResolvedValue({ data: { data: [], total: 0 } });
    renderWithProviders(<Home />, {
      auth: { user: { id: 'guest-1', roles: ['guest'] } },
    });

    expect(await screen.findByRole('link', { name: 'My account' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /join nest rivo/i })).not.toBeInTheDocument();
  });

  it('navigates between pages when total listings exceed page size', async () => {
    const user = userEvent.setup();
    api.get.mockImplementation((_url, { params }) => Promise.resolve({
      data: {
        data: [{
          _id: `property-${params.page || 1}`,
          title: `Villa Page ${params.page || 1}`,
          location: 'Goa',
          price: 4500,
          images: [],
        }],
        total: 15,
      },
    }));

    renderWithProviders(<Home />);
    expect(await screen.findByRole('heading', { name: 'Villa Page 1' })).toBeInTheDocument();
    expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(api.get).toHaveBeenLastCalledWith('/properties', {
      params: { limit: 12, page: 2, destination: undefined },
    }));
    expect(await screen.findByRole('heading', { name: 'Villa Page 2' })).toBeInTheDocument();
  });
});

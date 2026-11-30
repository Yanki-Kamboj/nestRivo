import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';

export const defaultAuth = {
  user: null,
  loading: false,
  login: async () => {},
  register: async () => {},
  logout: async () => {},
  refreshUser: async () => {},
  setUser: () => {},
};

export function renderWithProviders(ui, {
  route = '/',
  path = route,
  locationState,
  auth = {},
  routes = [],
} = {}) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: Infinity },
      mutations: { retry: false },
    },
  });

  const result = render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={{ ...defaultAuth, ...auth }}>
        <MemoryRouter initialEntries={[{ pathname: route, state: locationState }]}>
          <Routes>
            <Route path={path} element={ui} />
            {routes.map(({ path, element }) => (
              <Route key={path} path={path} element={element} />
            ))}
            <Route path="*" element={<p>Unexpected route</p>} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );

  return { ...result, queryClient };
}

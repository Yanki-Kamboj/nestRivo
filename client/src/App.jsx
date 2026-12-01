import { BrowserRouter, Link, Routes, Route } from 'react-router-dom';
import Home from './pages/Home';
import Login from './pages/Login';
import Signup from './pages/Signup';
import PropertyDetails from './pages/PropertyDetails';
import GuestOverview from './pages/GuestDashboard/Overview.jsx';
import GuestReservations from './pages/GuestReservations';
import GuestWishlist from './pages/GuestWishlist';
import HostDashboard from './pages/HostDashboard';
import HostOnboarding from './pages/HostOnboarding';
import HostPropertyForm from './pages/HostPropertyForm';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import RoleRoute from './components/RoleRoute.jsx';
import ReservationDetails from './pages/ReservationDetails';
import ForgotPassword from './pages/ForgotPassword';
import ResetPassword from './pages/ResetPassword';
import VerifyEmail from './pages/VerifyEmail';
import ResendVerification from './pages/ResendVerification';

const Unauthorized = () => (
  <main className="dashboard-page">
    <div className="dashboard-state">
      <h1>Access denied</h1>
      <p>You do not have permission to view this page.</p>
      <p><Link to="/dashboard">Return to dashboard</Link> · <Link to="/">Browse homes</Link></p>
    </div>
  </main>
);

// Simple 404 component
const NotFound = () => (
  <main className="dashboard-page">
    <div className="dashboard-state">
      <h1>404 – Page Not Found</h1>
      <p><Link to="/">Back to home</Link></p>
    </div>
  </main>
);

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Signup />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/verify-email" element={<VerifyEmail />} />
        <Route path="/resend-verification" element={<ResendVerification />} />
        <Route path="/properties/:propertyId" element={<PropertyDetails />} />
        {/* Protected routes */}
        <Route element={<ProtectedRoute />}>
          <Route path="/dashboard" element={<GuestOverview />} />
          <Route path="/dashboard/reservations" element={<GuestReservations />} />
          <Route path="/reservations/:bookingId" element={<ReservationDetails />} />
          <Route path="/dashboard/wishlist" element={<GuestWishlist />} />
          <Route path="/host/onboarding" element={<HostOnboarding />} />
          <Route element={<RoleRoute allowedRoles={['host']} />}>
            <Route path="/host/dashboard" element={<HostDashboard />} />
            <Route path="/host/properties/new" element={<HostPropertyForm />} />
          </Route>
        </Route>
        <Route path="/unauthorized" element={<Unauthorized />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}

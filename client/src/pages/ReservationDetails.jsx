import { useContext } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Mail, MapPin, Phone, Printer } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import api from '../api/axios';
import { getImageUrl } from '../utils/imageUrl';
import { AuthContext } from '../context/AuthContext';

export default function ReservationDetails() {
  const { bookingId } = useParams();
  const { user } = useContext(AuthContext);
  const reservation = useQuery({
    queryKey: ['reservation', bookingId],
    queryFn: () => api.get(`/bookings/${bookingId}`).then(response => response.data.data),
  });
  const booking = reservation.data;
  if (reservation.isLoading) return <main className="dashboard-page"><div className="dashboard-state">Loading reservation…</div></main>;
  if (reservation.isError) return <main className="dashboard-page"><div className="dashboard-state dashboard-error">Reservation not found or unavailable.</div></main>;

  const confirmed = booking.status === 'confirmed' || booking.status === 'completed' || Boolean(booking.acceptedAt);
  const isHost = String(booking.host?._id) === String(user?.id);
  const party = isHost ? booking.guest : booking.host;

  return (
    <main className="reservation-details-page">
      <header className="dashboard-header">
        <Link className="auth-brand auth-brand-dark" to="/"><span className="brand-mark"><MapPin size={18} /></span><span>NEST<span className="brand-accent">RIVO</span></span></Link>
        <button className="subtle-action" type="button" onClick={() => window.print()}><Printer size={15} /> Print summary</button>
      </header>
      <section className="reservation-details-content">
        <div className="reservation-details-heading">
          <div><p className="eyebrow login-eyebrow">BOOKING {booking.bookingReference}</p><h1>{booking.property?.title}</h1></div>
          <span className={`listing-status status-${booking.status}`}>{booking.status}</span>
        </div>
        {booking.property?.images?.[0] && <img className="reservation-hero" src={getImageUrl(booking.property.images[0])} alt={booking.property.title} loading="lazy" />}
        <div className="reservation-details-grid">
          <article><h2><CalendarDays size={17} /> Stay details</h2><p><strong>Check-in:</strong> {new Date(booking.checkIn).toLocaleDateString()}</p><p><strong>Check-out:</strong> {new Date(booking.checkOut).toLocaleDateString()}</p><p><strong>Guests:</strong> {booking.guestsCount}</p><p><strong>Nights:</strong> {booking.priceBreakdown?.nights || 0}</p></article>
          <article><h2>Price breakdown</h2><p>Base <strong>₹{Number(booking.priceBreakdown?.basePrice || 0).toFixed(2)}</strong></p><p>Cleaning <strong>₹{Number(booking.priceBreakdown?.cleaningFee || 0).toFixed(2)}</strong></p><p>Service & taxes <strong>₹{Number((booking.priceBreakdown?.serviceFee || 0) + (booking.priceBreakdown?.taxes || 0)).toFixed(2)}</strong></p><p className="reservation-total">Total <strong>₹{Number(booking.totalPrice).toFixed(2)}</strong></p><p>Payment: {booking.paymentStatus}</p></article>
          <article><h2><MapPin size={17} /> Location</h2><p>{booking.property?.location}</p><h3>Cancellation policy</h3><p>48+ hours: 100% refund · 24–48 hours: 50% refund · under 24 hours: no refund.</p></article>
          {confirmed ? (
            <article><h2>{isHost ? 'Guest contact' : 'Host contact'}</h2><p><strong>{party?.hostProfile?.displayName || party?.name}</strong></p>{party?.phone && <p><Phone size={14} /> {party.phone}</p>}{party?.hostProfile?.phone && <p><Phone size={14} /> {party.hostProfile.phone}</p>}<p><Mail size={14} /> {party?.email}</p></article>
          ) : (
            <article><h2>Contact privacy</h2><p>Contact details become available only after the host confirms this reservation.</p></article>
          )}
        </div>
      </section>
    </main>
  );
}

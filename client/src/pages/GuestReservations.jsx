import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, MapPin } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../api/axios';
import { getImageUrl } from '../utils/imageUrl';
import { useState } from 'react';
import NotificationBell from '../components/NotificationBell';

function ReviewForm({ booking, onReviewed }) {
  const [rating, setRating] = useState('5');
  const [comment, setComment] = useState('');

  const submitReview = async event => {
    event.preventDefault();
    try {
      await api.post('/reviews', { bookingId: booking._id, rating: Number(rating), comment });
      toast.success('Review shared');
      onReviewed();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not submit your review');
    }
  };

  return (
    <form className="review-form" onSubmit={submitReview}>
      <label>Rate your stay
        <select value={rating} onChange={event => setRating(event.target.value)}>
          {[5, 4, 3, 2, 1].map(value => <option value={value} key={value}>{value} / 5</option>)}
        </select>
      </label>
      <textarea aria-label="Review" value={comment} onChange={event => setComment(event.target.value)} maxLength={2000} placeholder="Share a few words about your stay" />
      <button type="submit">Leave a review</button>
    </form>
  );
}

export default function GuestReservations() {
  const queryClient = useQueryClient();
  const [activeTab, setActiveTab] = useState('All');
  const reservations = useQuery({
    queryKey: ['guestReservations'],
    queryFn: () => api.get('/bookings/mine').then(response => response.data.data),
  });

  const cancel = async bookingId => {
    if (!window.confirm('Cancel this reservation? The refund policy will be applied automatically.')) return;
    const reason = window.prompt('Optional cancellation reason:', '') || '';
    try {
      await api.patch(`/bookings/${bookingId}/cancel`, { reason });
      toast.success('Reservation cancelled');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['guestReservations'] }),
        queryClient.invalidateQueries({ queryKey: ['guestOverview'] }),
      ]);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not cancel this reservation');
    }
  };
  const tabs = ['All', 'Pending', 'Confirmed', 'Cancelled', 'Rejected', 'Completed'];
  const filtered = reservations.data?.filter(booking =>
    activeTab === 'All' || booking.status === activeTab.toLowerCase()
  ) || [];

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <Link className="auth-brand auth-brand-dark" to="/"><span className="brand-mark"><MapPin size={18} /></span><span>NEST<span className="brand-accent">RIVO</span></span></Link>
        <nav className="dashboard-page-nav" aria-label="Guest dashboard navigation">
          <Link className="onboarding-back" to="/#stays">Explore homes</Link>
          <Link className="onboarding-back" to="/dashboard">Guest dashboard</Link>
        </nav>
        <NotificationBell />
      </header>
      <section className="dashboard-content">
        <p className="eyebrow login-eyebrow">YOUR TRIPS</p>
        <h1 className="dashboard-title">Reservations</h1>
        <div className="reservation-tabs" role="tablist">
          {tabs.map(tab => <button type="button" role="tab" aria-selected={activeTab === tab} className={activeTab === tab ? 'active' : ''} key={tab} onClick={() => setActiveTab(tab)}>{tab}</button>)}
        </div>
        {reservations.isLoading && <div className="dashboard-state">Loading reservations…</div>}
        {reservations.isError && <div className="dashboard-state dashboard-error">Could not load reservations.</div>}
        {reservations.data?.length === 0 && <div className="dashboard-state">No reservations yet. <Link to="/">Explore homes</Link></div>}
        <div className="reservation-list">
          {filtered.map(booking => (
            <article className="reservation-card" key={booking._id}>
              {booking.property?.images?.[0] ? <img src={getImageUrl(booking.property.images[0])} alt="" loading="lazy" /> : <div className="reservation-image-placeholder"><MapPin size={20} /></div>}
              <div><h2>{booking.property?.title || 'Stay'}</h2><p><MapPin size={14} /> {booking.property?.location}</p><p><CalendarDays size={14} /> {new Date(booking.checkIn).toLocaleDateString()} – {new Date(booking.checkOut).toLocaleDateString()}</p><p>{booking.guestsCount || 1} guest(s) · ₹{Number(booking.totalPrice).toFixed(2)} · {booking.bookingReference}</p></div>
              <span className={`listing-status status-${booking.status}`}>{booking.status}</span>
              <div className="reservation-card-actions"><Link className="subtle-action" to={`/reservations/${booking._id}`}>View details</Link>{booking.status === 'confirmed' && <Link className="subtle-action" to={`/reservations/${booking._id}`}>Contact host</Link>}</div>
              {['pending', 'confirmed'].includes(booking.status) && new Date(booking.checkIn) > new Date() && <button className="subtle-action" type="button" onClick={() => cancel(booking._id)}>Cancel reservation</button>}
              {(booking.status === 'completed' || (booking.status === 'confirmed' && new Date(booking.checkOut) <= new Date())) && (
                booking.reviewed
                  ? <p className="reservation-review-done">Review submitted</p>
                  : <ReviewForm booking={booking} onReviewed={() => queryClient.invalidateQueries({ queryKey: ['guestReservations'] })} />
              )}
            </article>
          ))}
        </div>
      </section>
    </main>
  );
}

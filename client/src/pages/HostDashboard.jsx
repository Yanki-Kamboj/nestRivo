import { useContext, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarDays, Mail, MapPin, Phone, Plus, Wallet } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../api/axios';
import { getImageUrl } from '../utils/imageUrl';
import DashboardSwitcher from '../components/DashboardSwitcher';
import { AuthContext } from '../context/AuthContext';
import NotificationBell from '../components/NotificationBell';

function ListingCard({ property, onUpdated }) {
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const queryClient = useQueryClient();
  const blockedDates = useQuery({
    queryKey: ['hostBlockedDates', property._id],
    queryFn: () => api.get(`/host/properties/${property._id}/blocked-dates`).then(response => response.data.data),
  });

  const toggleActive = async () => {
    try {
      await api.patch(`/properties/${property._id}`, { isActive: !property.isActive });
      toast.success(property.isActive ? 'Listing paused' : 'Listing activated');
      onUpdated();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update listing');
    }
  };

  const blockDates = async event => {
    event.preventDefault();
    try {
      await api.post(`/host/properties/${property._id}/blocked-dates`, { start, end });
      toast.success('Availability updated');
      setStart('');
      setEnd('');
      queryClient.invalidateQueries({ queryKey: ['hostBlockedDates', property._id] });
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not block those dates');
    }
  };

  const updateListing = async event => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    try {
      await api.patch(`/properties/${property._id}`, {
        title: formData.get('title'),
        description: formData.get('description'),
        price: Number(formData.get('price')),
      });
      toast.success('Listing updated');
      setIsEditing(false);
      onUpdated();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update listing');
    }
  };

  const deleteListing = async () => {
    if (!window.confirm('Remove this listing? This cannot be undone.')) return;
    try {
      await api.delete(`/properties/${property._id}`);
      toast.success('Listing removed');
      onUpdated();
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not remove listing');
    }
  };

  const removeBlockedDate = async blockedDateId => {
    try {
      await api.delete(`/host/blocked-dates/${blockedDateId}`);
      toast.success('Blocked dates removed');
      queryClient.invalidateQueries({ queryKey: ['hostBlockedDates', property._id] });
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update availability');
    }
  };

  return (
    <article className="host-listing-card">
      {property.images?.[0] ? (
        <img src={getImageUrl(property.images[0])} alt="" loading="lazy" />
      ) : (
        <div className="host-listing-placeholder"><MapPin size={22} /></div>
      )}
      <div className="host-listing-details">
        <div className="host-listing-title-row">
          <div><h3>{property.title}</h3><p>{property.location}</p></div>
          <span className={`listing-status status-${property.approvalStatus}`}>{property.approvalStatus}</span>
        </div>
        <p className="home-price"><strong>₹{Number(property.price).toLocaleString()}</strong> <span>/ night</span></p>
        <div className="host-listing-actions">
          <button className="subtle-action" type="button" onClick={() => setIsEditing(value => !value)}>
            {isEditing ? 'Cancel edit' : 'Edit details'}
          </button>
        <button className="subtle-action" type="button" onClick={toggleActive}>
          {property.isActive ? 'Pause listing' : 'Activate listing'}
        </button>
          <button className="subtle-action host-delete-action" type="button" onClick={deleteListing}>Remove</button>
        </div>
        {isEditing && (
          <form className="listing-edit-form" onSubmit={updateListing}>
            <label>Title<input name="title" defaultValue={property.title} minLength="3" maxLength="120" required /></label>
            <label>Description<textarea name="description" defaultValue={property.description} minLength="10" maxLength="5000" required /></label>
            <label>Price per night<input name="price" type="number" defaultValue={property.price} min="1" step="1" required /></label>
            <button type="submit">Save changes</button>
          </form>
        )}
        <form className="block-dates-form" onSubmit={blockDates}>
          <label><CalendarDays size={15} /> Block dates</label>
          <div>
            <input aria-label="Block from" type="date" value={start} onChange={event => setStart(event.target.value)} required />
            <input aria-label="Block until" type="date" value={end} onChange={event => setEnd(event.target.value)} required />
            <button type="submit">Save dates</button>
          </div>
        </form>
        {blockedDates.data?.length > 0 && (
          <ul className="blocked-date-list">
            {blockedDates.data.map(blockedDate => (
              <li key={blockedDate._id}>
                <span>{new Date(blockedDate.start).toLocaleDateString()} – {new Date(blockedDate.end).toLocaleDateString()}</span>
                <button type="button" onClick={() => removeBlockedDate(blockedDate._id)}>Unblock</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

export default function HostDashboard() {
  const [hostTab, setHostTab] = useState('All Requests');
  const [dashboardTab, setDashboardTab] = useState('bookings');
  const { user } = useContext(AuthContext);
  const queryClient = useQueryClient();
  const overview = useQuery({
    queryKey: ['hostOverview'],
    queryFn: () => api.get('/host/overview').then(response => response.data.data.analytics),
  });
  const listings = useQuery({
    queryKey: ['hostProperties'],
    queryFn: () => api.get('/properties/mine').then(response => response.data.data),
  });
  const bookings = useQuery({
    queryKey: ['hostBookings'],
    queryFn: () => api.get('/host/bookings').then(response => response.data.data),
  });
  const stats = overview.data || {};
  const pendingCount = (bookings.data || []).filter(booking => booking.status === 'pending').length;
  const hostDashboardTabs = [
    { id: 'bookings', label: 'Guest bookings', count: bookings.data?.length || 0 },
    { id: 'listings', label: 'Your listings', count: listings.data?.length || 0 },
  ];

  const decideBooking = async (bookingId, status) => {
    const reason = status === 'rejected' ? (window.prompt('Optional rejection reason:', '') || '') : '';
    if (!window.confirm(status === 'confirmed' ? 'Confirm this booking?' : status === 'rejected' ? 'Reject this booking?' : 'Mark this stay complete?')) return;
    try {
      await api.patch(`/host/bookings/${bookingId}/status`, { status, reason });
      toast.success(status === 'confirmed' ? 'Booking confirmed' : status === 'completed' ? 'Stay marked complete' : 'Booking declined');
      queryClient.invalidateQueries({ queryKey: ['hostBookings'] });
      queryClient.invalidateQueries({ queryKey: ['hostOverview'] });
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update booking');
    }
  };
  const hostTabs = ['All Requests', 'Pending', 'Confirmed', 'Cancelled', 'Completed'];
  const visibleBookings = (bookings.data || []).filter(booking =>
    hostTab === 'All Requests' || booking.status === hostTab.toLowerCase()
  );

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <Link className="auth-brand auth-brand-dark" to="/">
          <span className="brand-mark"><MapPin size={18} strokeWidth={2.5} /></span>
          <span>NEST<span className="brand-accent">RIVO</span></span>
        </Link>
        <DashboardSwitcher user={user} active="host" />
        <NotificationBell />
      </header>
      <section className="dashboard-content host-dashboard-content">
        <p className="eyebrow login-eyebrow">WELCOME, {user?.hostProfile?.displayName || user?.name}</p>
        <h1 className="dashboard-title">Host dashboard</h1>
        <p className="dashboard-intro">Your guest account is still active. Switch dashboards whenever you need to.</p>
        <div className="dashboard-quick-links">
          <Link to="/#stays">Explore homes</Link>
        </div>

        <div className="host-stats-grid">
          <article className="stat-card"><span className="stat-icon"><MapPin size={17} /></span><span className="stat-label">Your listings</span><strong className="stat-value">{stats.totalListings ?? '—'}</strong></article>
          <article className="stat-card"><span className="stat-icon"><CalendarDays size={17} /></span><span className="stat-label">Upcoming bookings</span><strong className="stat-value">{stats.upcomingBookings ?? '—'}</strong></article>
          <article className="stat-card"><span className="stat-icon"><Wallet size={17} /></span><span className="stat-label">Completed-stay earnings</span><strong className="stat-value">₹{Number(stats.earnings || 0).toFixed(2)}</strong></article>
        </div>

        <nav className="host-dashboard-tabs" aria-label="Host dashboard sections">
          {hostDashboardTabs.map(tab => (
            <button
              type="button"
              key={tab.id}
              className={dashboardTab === tab.id ? 'active' : ''}
              aria-current={dashboardTab === tab.id ? 'page' : undefined}
              onClick={() => setDashboardTab(tab.id)}
            >
              {tab.label}<span>{tab.count}</span>
              {tab.id === 'bookings' && pendingCount > 0 && <em>{pendingCount} to review</em>}
            </button>
          ))}
        </nav>

        {dashboardTab === 'listings' && <>
        <div className="dashboard-section-heading">
          <div><h2>Your listings</h2><p>Listings stay attached to your existing user account.</p></div>
          <Link className="add-listing-button" to="/host/properties/new"><Plus size={16} /> Add a home</Link>
        </div>
        {listings.isLoading && <div className="dashboard-state">Loading your listings…</div>}
        {listings.isError && <div className="dashboard-state dashboard-error">Could not load your listings.</div>}
        {listings.data?.length === 0 && <div className="dashboard-state">You haven’t listed a home yet. Add one to get started.</div>}
        {listings.data?.length > 0 && (
          <div className="host-listings">
            {listings.data.map(property => (
              <ListingCard
                key={property._id}
                property={property}
                onUpdated={() => queryClient.invalidateQueries({ queryKey: ['hostProperties'] })}
              />
            ))}
          </div>
        )}
        </>}

        {dashboardTab === 'bookings' && <>
        <div className="dashboard-section-heading host-bookings-heading"><div><h2>Guest bookings</h2><p>Respond to booking requests for your homes.</p></div></div>
        {pendingCount > 0 && <div className="booking-review-banner"><CalendarDays size={18} /><div><strong>{pendingCount} {pendingCount === 1 ? 'guest is' : 'guests are'} waiting for your response</strong><span>Review the dates and details, then confirm or decline each request.</span></div></div>}
        <div className="reservation-tabs" role="tablist" aria-label="Filter guest bookings">{hostTabs.map(tab => <button type="button" role="tab" aria-selected={hostTab === tab} className={hostTab === tab ? 'active' : ''} key={tab} onClick={() => setHostTab(tab)}>{tab}{tab === 'Pending' && pendingCount > 0 ? ` (${pendingCount})` : ''}</button>)}</div>
        {bookings.isLoading && <div className="dashboard-state">Loading bookings…</div>}
        {bookings.isError && <div className="dashboard-state dashboard-error">Could not load bookings.</div>}
        {bookings.data?.length === 0 && <div className="dashboard-state">No guest bookings yet.</div>}
        {!bookings.isLoading && !bookings.isError && bookings.data?.length > 0 && visibleBookings.length === 0 && <div className="dashboard-state">No {hostTab.toLowerCase()} bookings right now.</div>}
        {visibleBookings.map(booking => (
          <article className={`host-booking-card host-booking-${booking.status}`} key={booking._id}>
            {booking.property?.images?.[0]
              ? <img className="host-booking-image" src={getImageUrl(booking.property.images[0])} alt="" loading="lazy" />
              : <div className="host-booking-image host-booking-image-placeholder"><MapPin size={22} /></div>}
            <div className="host-booking-main">
              <div className="host-booking-card-heading">
                <div><span className="host-booking-property">{booking.property?.title || 'Your property'}</span><p>{booking.property?.location}</p></div>
                <span className={`listing-status status-${booking.status}`}>{booking.status}</span>
              </div>
              <div className="host-booking-guest"><span className="guest-avatar">{(booking.guest?.name || 'G').slice(0, 1).toUpperCase()}</span><div><strong>{booking.guest?.name || 'Guest'}</strong><span>{booking.guestsCount || 1} guest{booking.guestsCount === 1 ? '' : 's'} · ₹{Number(booking.totalPrice).toFixed(2)}</span></div></div>
              <div className="host-booking-stay"><span><small>CHECK-IN</small><strong>{new Date(booking.checkIn).toLocaleDateString()}</strong></span><span className="stay-divider">→</span><span><small>CHECK-OUT</small><strong>{new Date(booking.checkOut).toLocaleDateString()}</strong></span></div>
              {booking.bookingReference && <p className="host-booking-reference">Reservation {booking.bookingReference}</p>}
              {(booking.status === 'confirmed' || booking.status === 'completed' || booking.acceptedAt) && (
                <div className="host-guest-contact">
                  <strong>Contact details · confirmed</strong>
                  {booking.guest?.email && <a href={`mailto:${booking.guest.email}`}><Mail size={14} /> {booking.guest.email}</a>}
                  {(booking.guestPhone || booking.guest?.phone) && <a href={`tel:${booking.guestPhone || booking.guest.phone}`}><Phone size={14} /> {booking.guestPhone || booking.guest.phone}</a>}
                  {!booking.guest?.email && !booking.guest?.phone && <p>Guest has not added contact details.</p>}
                </div>
              )}
              <div className="booking-actions host-booking-actions">
              <Link className="subtle-action" to={`/reservations/${booking._id}`}>View details</Link>
              {(booking.status === 'confirmed' || booking.status === 'completed' || booking.acceptedAt) && (booking.guestPhone || booking.guest?.phone) && <a className="subtle-action" href={`tel:${booking.guestPhone || booking.guest.phone}`}><Phone size={13} /> Call guest</a>}
              {booking.status === 'pending' && <>
                <button type="button" onClick={() => decideBooking(booking._id, 'confirmed')}>Confirm</button>
                <button className="booking-decline-button" type="button" onClick={() => decideBooking(booking._id, 'rejected')}>Decline</button>
              </>}
              {booking.status === 'confirmed' && new Date(booking.checkOut) <= new Date() && (
                <button type="button" onClick={() => decideBooking(booking._id, 'completed')}>Mark completed</button>
              )}
              </div>
            </div>
          </article>
        ))}
        <p className="dashboard-footnote">Earnings shown are based on completed stays; payment processing is not configured.</p>
        </>}
      </section>
    </main>
  );
}

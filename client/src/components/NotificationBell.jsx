import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import api from '../api/axios';

export default function NotificationBell() {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const data = useQuery({
    queryKey: ['notifications'],
    queryFn: () => api.get('/notifications').then(response => response.data.data),
    refetchInterval: 60_000,
  });
  const unreadNotifications = data.data?.notifications?.filter(notification => !notification.isRead) || [];

  const openNotification = async notification => {
    try {
      await api.patch(`/notifications/${notification._id}/read`);
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (notification.type === 'review_reminder') navigate('/dashboard/reservations');
      else if (notification.booking) navigate(`/reservations/${notification.booking}`);
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not open this notification');
    }
  };

  const markAll = async () => {
    try {
      await api.patch('/notifications/read-all');
      queryClient.invalidateQueries({ queryKey: ['notifications'] });
    } catch (error) {
      toast.error(error.response?.data?.message || 'Could not update notifications');
    }
  };

  return (
    <div className="notification-bell">
      <button type="button" aria-label="Notifications" onClick={() => setOpen(value => !value)}>
        <Bell size={18} />
        {data.data?.unreadCount > 0 && <span>{data.data.unreadCount}</span>}
      </button>
      {open && (
        <div className="notification-dropdown">
          <div className="notification-dropdown-header"><strong>Notifications</strong><button type="button" onClick={markAll}>Mark all read</button></div>
          {unreadNotifications.length ? unreadNotifications.map(notification => (
            <button className={notification.isRead ? '' : 'unread'} type="button" key={notification._id} onClick={() => openNotification(notification)}>
              <strong>{notification.title}</strong><span>{notification.message}</span>
            </button>
          )) : <p>No unread notifications.</p>}
        </div>
      )}
    </div>
  );
}

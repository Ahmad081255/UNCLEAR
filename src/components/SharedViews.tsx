import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Bell, CheckCheck, Lock, User } from 'lucide-react';
import { ApiError, apiFetch } from '../api.ts';
import type { AppMeta, NotificationItem, UserProfile } from '../types.ts';
import { formatDateTime } from './StatusBadge.tsx';

export function NotificationsView({
  onUnreadChange,
}: {
  onUnreadChange: (unreadCount: number) => void;
}) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ notifications: NotificationItem[]; unread_count: number }>(
        `/api/notifications${unreadOnly ? '?unread_only=1' : ''}`
      );
      setNotifications(res.notifications);
      onUnreadChange(res.unread_count);
    } finally {
      setLoading(false);
    }
  }, [unreadOnly, onUnreadChange]);

  useEffect(() => {
    load().catch(() => {});
  }, [load]);

  async function markRead(id: number) {
    await apiFetch(`/api/notifications/${id}/read`, { method: 'PATCH' });
    await load();
  }

  async function markAllRead() {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    await load();
  }

  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Notifications</h1>
          <p className="text-sm text-slate-600 mt-1">
            Real-time clearance status updates, approvals, correction requests, and alerts.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setUnreadOnly((v) => !v)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md border ${
              unreadOnly
                ? 'bg-[#0F2544] text-white border-[#0F2544]'
                : 'bg-white text-slate-700 border-slate-300'
            }`}
          >
            {unreadOnly ? 'Showing Unread' : 'Filter Unread'}
          </button>
          <button
            type="button"
            onClick={markAllRead}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-teal-700 border border-teal-200 bg-teal-50/50 hover:bg-teal-50 rounded-md"
          >
            <CheckCheck className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Mark All Read</span>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading notifications...</div>
        ) : notifications.length === 0 ? (
          <div className="p-10 text-center">
            <Bell className="w-8 h-8 text-slate-400 mx-auto mb-2" aria-hidden="true" />
            <p className="text-sm text-slate-600">No notifications to display.</p>
          </div>
        ) : (
          notifications.map((n) => (
            <div
              key={n.notification_id}
              className={`p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                n.is_read === 0 ? 'bg-slate-50/80' : 'bg-white'
              }`}
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-slate-900">{n.title}</span>
                  {n.is_read === 0 && (
                    <span className="text-xs font-semibold text-teal-700">· Unread</span>
                  )}
                </div>
                <p className="text-sm text-slate-600 mt-1">{n.message}</p>
                <p className="text-xs font-mono text-slate-400 mt-1.5">
                  {formatDateTime(n.created_at)}
                </p>
              </div>
              {n.is_read === 0 && (
                <button
                  type="button"
                  onClick={() => markRead(n.notification_id)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-white shrink-0"
                >
                  Mark Read
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function AccountSettingsView({
  user,
  meta,
  onUpdated,
}: {
  user: UserProfile;
  meta: AppMeta | null;
  onUpdated: (user: UserProfile) => void;
}) {
  const [fullName, setFullName] = useState(user.full_name);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ message: string; user: UserProfile }>('/api/auth/account', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: fullName.trim(),
          ...(newPassword
            ? {
                current_password: currentPassword,
                new_password: newPassword,
                new_password_confirmation: confirmPassword,
              }
            : {}),
        }),
      });
      onUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setMsg({ type: 'success', text: res.message });
    } catch (err) {
      setMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to update account settings.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Account Settings</h1>
        <p className="text-sm text-slate-600 mt-1">
          Manage your display name, password security, and review system architecture details.
        </p>
      </div>

      {msg && (
        <div
          role="alert"
          className={`p-4 rounded-md border text-sm ${
            msg.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {msg.text}
        </div>
      )}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="flex items-center gap-2 pb-3 border-b border-slate-200">
          <User className="w-4 h-4 text-[#0F2544]" aria-hidden="true" />
          <h2 className="font-display text-base font-bold text-slate-900">Account Details</h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email Address</label>
            <input
              type="email"
              disabled
              value={user.email}
              className="w-full px-3 py-2 text-sm bg-slate-50 text-slate-500 border border-slate-200 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Role</label>
            <input
              type="text"
              disabled
              value={user.role_display_name}
              className="w-full px-3 py-2 text-sm bg-slate-50 text-slate-600 border border-slate-200 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Assigned Department / Unit
            </label>
            <input
              type="text"
              disabled
              value={user.department_name || 'System-Wide'}
              className="w-full px-3 py-2 text-sm bg-slate-50 text-slate-600 border border-slate-200 rounded-md"
            />
          </div>
        </div>

        <div className="flex items-center gap-2 pt-3 pb-2 border-b border-slate-200">
          <Lock className="w-4 h-4 text-[#0F2544]" aria-hidden="true" />
          <h2 className="font-display text-base font-bold text-slate-900">
            Change Password (Optional)
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Current Password
            </label>
            <input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">New Password</label>
            <input
              type="password"
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Confirm New Password
            </label>
            <input
              type="password"
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 bg-[#0F2544] hover:bg-[#16345E] text-white text-sm font-semibold rounded-md"
          >
            {saving ? 'Saving...' : 'Save Account Settings'}
          </button>
        </div>
      </form>

      <section className="bg-white border border-slate-200 rounded-lg p-6 text-xs text-slate-600 space-y-1.5">
        <h3 className="font-display text-sm font-bold text-slate-900">
          Three-Tier Architecture Transparency
        </h3>
        <p>
          <span className="font-semibold text-slate-800">Active Runtime Database:</span> React 19
          frontend connected to Express REST API +{' '}
          {meta?.database_label || 'SQLite database'} ({meta?.runtime_mode}).
        </p>
        <p>
          <span className="font-semibold text-slate-800">Email Notification Transport:</span>{' '}
          {meta?.email_transport || 'In-App Only (SMTP Not Configured)'} — automated alerts for
          registration, clearance submission, unit approvals/rejections, and final certificate
          unlock.
        </p>
        <p>
          <span className="font-semibold text-slate-800">Production Target Backend:</span>{' '}
          {meta?.production_target || 'Laravel 11 (PHP) REST API + MySQL 8'} — complete migrations,
          models, policies, controllers, seeders, and PHPUnit tests are provided in{' '}
          <span className="font-mono text-slate-900">/laravel-backend</span>.
        </p>
      </section>
    </div>
  );
}

import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Bell,
  Building2,
  ClipboardCheck,
  FileCheck2,
  FilePlus2,
  FlaskConical,
  GraduationCap,
  History,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Settings,
  UserCircle2,
  Users,
  X,
} from 'lucide-react';
import { apiFetch, setAuthToken } from './api.ts';
import { AdminViews } from './components/AdminViews.tsx';
import { AuthPages } from './components/AuthPages.tsx';
import { AccountSettingsView, NotificationsView } from './components/SharedViews.tsx';
import { StaffViews } from './components/StaffViews.tsx';
import { StudentViews } from './components/StudentViews.tsx';
import type { AppMeta, PageId, StudentRecord, UserProfile } from './types.ts';

interface NavItem {
  id: PageId;
  label: string;
  Icon: typeof LayoutDashboard;
  badgeCount?: number;
}

export default function App() {
  const [meta, setMeta] = useState<AppMeta | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [student, setStudent] = useState<StudentRecord | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [activePage, setActivePage] = useState<PageId>('student-dashboard');
  const [selectedRequestId, setSelectedRequestId] = useState<number | null>(null);
  const [selectedApprovalId, setSelectedApprovalId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadMeta = useCallback(async () => {
    try {
      const data = await apiFetch<AppMeta>('/api/meta');
      setMeta(data);
    } catch {
      // handled gracefully by defaults
    }
  }, []);

  useEffect(() => {
    loadMeta();
  }, [loadMeta]);

  const refreshNotificationCount = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiFetch<{ unread_count: number }>('/api/notifications?unread_only=1');
      setUnreadNotifications(res.unread_count);
    } catch {
      // ignore
    }
  }, [user]);

  function handleAuthenticated(payload: {
    user: UserProfile;
    student: StudentRecord | null;
    unread_notifications: number;
  }) {
    setUser(payload.user);
    setStudent(payload.student);
    setUnreadNotifications(payload.unread_notifications);

    if (payload.user.role_name === 'admin') {
      setActivePage('admin-dashboard');
    } else if (
      payload.user.role_name === 'departmental_staff' ||
      payload.user.role_name === 'department_head'
    ) {
      setActivePage('staff-dashboard');
    } else {
      setActivePage('student-dashboard');
    }
  }

  async function handleLogout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // continue client cleanup
    }
    setAuthToken(null);
    setUser(null);
    setStudent(null);
    setSelectedRequestId(null);
    setSelectedApprovalId(null);
    setMobileMenuOpen(false);
  }

  if (!user) {
    return <AuthPages meta={meta} onAuthenticated={handleAuthenticated} />;
  }

  const navItems: NavItem[] = [];
  if (user.role_name === 'student') {
    navItems.push(
      { id: 'student-dashboard', label: 'Dashboard', Icon: LayoutDashboard },
      { id: 'student-profile', label: 'Student Profile', Icon: UserCircle2 },
      { id: 'student-apply', label: 'New Application', Icon: FilePlus2 },
      { id: 'student-progress', label: 'Clearance Progress', Icon: FileCheck2 },
      { id: 'student-history', label: 'Clearance History', Icon: History }
    );
  } else if (
    user.role_name === 'departmental_staff' ||
    user.role_name === 'department_head'
  ) {
    navItems.push(
      { id: 'staff-dashboard', label: 'Staff Dashboard', Icon: LayoutDashboard },
      { id: 'staff-requests', label: 'Assigned Requests', Icon: ClipboardCheck }
    );
    if (selectedApprovalId) {
      navItems.push({ id: 'staff-review', label: 'Request Review Details', Icon: FileCheck2 });
    }
  } else if (user.role_name === 'admin') {
    navItems.push(
      { id: 'admin-dashboard', label: 'Admin Dashboard', Icon: LayoutDashboard },
      { id: 'admin-users', label: 'User Management', Icon: Users },
      { id: 'admin-departments', label: 'Departments & Units', Icon: Building2 },
      { id: 'admin-requirements', label: 'Clearance Requirements', Icon: ListChecks },
      { id: 'admin-reports', label: 'Reports & Audit Logs', Icon: BarChart3 },
      { id: 'admin-tests', label: 'Testing & Benchmarks', Icon: FlaskConical }
    );
  }

  navItems.push(
    {
      id: 'notifications',
      label: 'Notifications',
      Icon: Bell,
      badgeCount: unreadNotifications > 0 ? unreadNotifications : undefined,
    },
    { id: 'account-settings', label: 'Account Settings', Icon: Settings }
  );

  const currentNavLabel =
    navItems.find((n) => n.id === activePage)?.label || 'Workspace';

  function navigateTo(page: PageId) {
    setActivePage(page);
    setMobileMenuOpen(false);
  }

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-[#0F2544] text-slate-100">
        <div className="h-16 px-5 flex items-center gap-3 border-b border-white/10">
          <div className="w-8 h-8 rounded-md bg-teal-600 text-white flex items-center justify-center shrink-0">
            <GraduationCap className="w-4 h-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <span className="font-display font-bold text-base text-white block truncate">
              UniClear
            </span>
            <span className="text-[11px] text-slate-300 block truncate">
              {meta?.institution_short || 'MIVA'} Clearance Portal
            </span>
          </div>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-1 overflow-y-auto" aria-label="Primary Sidebar">
          {navItems.map(({ id, label, Icon, badgeCount }) => {
            const active = activePage === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => navigateTo(id)}
                className={`w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-md text-sm font-medium transition-colors ${
                  active
                    ? 'bg-teal-700 text-white'
                    : 'text-slate-200 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                </span>
                {badgeCount !== undefined && (
                  <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-white/15 text-white tabular-nums">
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10">
          <div className="mb-3">
            <p className="text-xs font-semibold text-white truncate">{user.full_name}</p>
            <p className="text-[11px] text-slate-300 truncate">{user.role_display_name}</p>
            {user.department_name && (
              <p className="text-[11px] text-teal-300 truncate">{user.department_name}</p>
            )}
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-100 bg-white/10 hover:bg-white/15 rounded-md transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-72 max-w-[85vw] bg-[#0F2544] text-white flex flex-col z-10">
            <div className="h-14 px-4 flex items-center justify-between border-b border-white/10">
              <span className="font-display font-bold text-base">UniClear</span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-300 hover:text-white"
                aria-label="Close navigation menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {navItems.map(({ id, label, Icon, badgeCount }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => navigateTo(id)}
                  className={`w-full flex items-center justify-between px-3 py-2.5 rounded-md text-sm font-medium ${
                    activePage === id ? 'bg-teal-700 text-white' : 'text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="w-4 h-4" aria-hidden="true" />
                    <span>{label}</span>
                  </span>
                  {badgeCount !== undefined && (
                    <span className="font-mono text-xs tabular-nums">{badgeCount}</span>
                  )}
                </button>
              ))}
            </nav>
            <div className="p-4 border-t border-white/10">
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold bg-white/10 rounded-md"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="no-print h-14 sm:h-16 bg-white border-b border-slate-200 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md"
              aria-label="Open navigation menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <div className="text-xs text-slate-500 truncate">
                {meta?.institution_name || 'MIVA Open University, Abuja'}{' '}
                <span aria-hidden="true">/</span> {currentNavLabel}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('notifications')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Bell className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
              <span>Notifications</span>
              {unreadNotifications > 0 && (
                <span className="font-mono font-semibold text-teal-700 tabular-nums">
                  ({unreadNotifications})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Sign Out</span>
            </button>
          </div>
        </header>

        {/* Main Viewport */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activePage === 'notifications' && (
            <NotificationsView onUnreadChange={setUnreadNotifications} />
          )}

          {activePage === 'account-settings' && (
            <AccountSettingsView user={user} meta={meta} onUpdated={setUser} />
          )}

          {user.role_name === 'student' &&
            activePage.startsWith('student-') && (
              <StudentViews
                page={activePage}
                user={user}
                student={student}
                meta={meta}
                selectedRequestId={selectedRequestId}
                onSelectRequest={setSelectedRequestId}
                onNavigate={navigateTo}
                onProfileUpdated={(nextUser, nextStudent) => {
                  setUser(nextUser);
                  setStudent(nextStudent);
                }}
                onNotifyRefresh={refreshNotificationCount}
              />
            )}

          {(user.role_name === 'departmental_staff' ||
            user.role_name === 'department_head') &&
            activePage.startsWith('staff-') && (
              <StaffViews
                page={activePage}
                user={user}
                meta={meta}
                selectedApprovalId={selectedApprovalId}
                onSelectApproval={setSelectedApprovalId}
                onNavigate={navigateTo}
              />
            )}

          {user.role_name === 'admin' && activePage.startsWith('admin-') && (
            <AdminViews
              page={activePage}
              meta={meta}
              onNavigate={navigateTo}
              onMetaChanged={loadMeta}
            />
          )}
        </main>
      </div>
    </div>
  );
}

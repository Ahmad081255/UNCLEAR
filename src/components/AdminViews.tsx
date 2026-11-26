import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  Building2,
  Download,
  FileSpreadsheet,
  Mail,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import { ApiError, apiFetch, downloadAuthenticatedFile, setAuthToken } from '../api.ts';
import type {
  AppMeta,
  AuditLogItem,
  ClearanceRequest,
  ClearanceRequirement,
  ClearanceSession,
  Department,
  PageId,
} from '../types.ts';
import { ConfirmModal } from './ConfirmModal.tsx';
import { StatusIndicator, formatDateTime } from './StatusBadge.tsx';
import { SystemTestSuiteView } from './SystemTestSuiteView.tsx';

interface AdminViewsProps {
  page: PageId;
  meta: AppMeta | null;
  onNavigate: (page: PageId) => void;
  onMetaChanged: () => void;
}

interface AdminUserRow {
  user_id: number;
  role_id: number;
  department_id: number | null;
  full_name: string;
  email: string;
  account_status: 'active' | 'inactive';
  role_name: string;
  role_display_name: string;
  department_name: string | null;
  matric_number: string | null;
  last_login_at: string | null;
}

interface RoleRow {
  role_id: number;
  role_name: string;
  display_name: string;
  description: string;
}

export function AdminViews({ page, meta, onNavigate, onMetaChanged }: AdminViewsProps) {
  if (page === 'admin-users') {
    return <AdminUsersView meta={meta} />;
  }
  if (page === 'admin-departments') {
    return <AdminDepartmentsView meta={meta} onMetaChanged={onMetaChanged} />;
  }
  if (page === 'admin-requirements') {
    return <AdminRequirementsView meta={meta} />;
  }
  if (page === 'admin-reports') {
    return <AdminReportsView meta={meta} onMetaChanged={onMetaChanged} />;
  }
  if (page === 'admin-tests') {
    return <SystemTestSuiteView meta={meta} />;
  }
  return <AdminDashboardView onNavigate={onNavigate} />;
}

// ---------------------------------------------------------------------------
// Admin Dashboard + Institution-wide Requests Monitor
// ---------------------------------------------------------------------------
function AdminDashboardView({ onNavigate }: { onNavigate: (page: PageId) => void }) {
  const [userCounts, setUserCounts] = useState<Record<string, number>>({});
  const [requestCounts, setRequestCounts] = useState<Record<string, number>>({});
  const [unitBreakdown, setUnitBreakdown] = useState<Array<Record<string, unknown>>>([]);
  const [requests, setRequests] = useState<ClearanceRequest[]>([]);
  const [recentLogs, setRecentLogs] = useState<AuditLogItem[]>([]);
  const [selectedReq, setSelectedReq] = useState<ClearanceRequest | null>(null);

  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dash, reqList] = await Promise.all([
        apiFetch<{
          user_counts: Record<string, number>;
          request_counts: Record<string, number>;
          unit_breakdown: Array<Record<string, unknown>>;
          recent_audit_logs: AuditLogItem[];
        }>('/api/admin/dashboard'),
        apiFetch<{ requests: ClearanceRequest[] }>(
          `/api/admin/requests?status=${encodeURIComponent(statusFilter)}&q=${encodeURIComponent(q.trim())}`
        ),
      ]);
      setUserCounts(dash.user_counts);
      setRequestCounts(dash.request_counts);
      setUnitBreakdown(dash.unit_breakdown);
      setRecentLogs(dash.recent_audit_logs);
      setRequests(reqList.requests);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load admin dashboard.');
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            System Administration &amp; Oversight
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Institution-wide clearance monitoring, departmental metrics, and audit activity.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('admin-users')}
            className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            Manage Users
          </button>
          <button
            type="button"
            onClick={() => onNavigate('admin-tests')}
            className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
          >
            Testing &amp; Benchmarks
          </button>
          <button
            type="button"
            onClick={() => onNavigate('admin-reports')}
            className="px-3.5 py-2 text-sm font-semibold text-white bg-[#0F2544] hover:bg-[#16345E] rounded-md whitespace-nowrap"
          >
            Reports &amp; Logs
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
          {error}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Total Clearance Requests</p>
          <p className="font-mono text-2xl font-bold text-slate-900 mt-2 tabular-nums">
            {requestCounts.total_requests ?? 0}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {requestCounts.pending ?? 0} pending · {requestCounts.in_progress ?? 0} in progress
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Completed Approvals</p>
          <p className="font-mono text-2xl font-bold text-emerald-700 mt-2 tabular-nums">
            {requestCounts.approved ?? 0}
          </p>
          <p className="text-xs text-slate-500 mt-1">All mandatory units cleared</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Corrections &amp; Rejections</p>
          <p className="font-mono text-2xl font-bold text-amber-700 mt-2 tabular-nums">
            {(requestCounts.correction_required ?? 0) + (requestCounts.rejected ?? 0)}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {requestCounts.correction_required ?? 0} corrections · {requestCounts.rejected ?? 0}{' '}
            rejected
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Registered Accounts</p>
          <p className="font-mono text-2xl font-bold text-[#0F2544] mt-2 tabular-nums">
            {userCounts.total_users ?? 0}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {userCounts.total_students ?? 0} students · {userCounts.total_staff ?? 0} officers
          </p>
        </div>
      </div>

      {/* Institution-Wide Requests Monitor */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <h2 className="font-display text-base font-bold text-slate-900">
            All Clearance Requests Across Institution
          </h2>
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative">
              <Search
                className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search student, matric, ref..."
                className="pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-md w-full sm:w-64"
              />
            </div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="in_progress">In Progress</option>
              <option value="correction_required">Correction Required</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-5">Reference</th>
                <th className="py-3 px-4">Student</th>
                <th className="py-3 px-4">Department</th>
                <th className="py-3 px-4">Session &amp; Type</th>
                <th className="py-3 px-4">Progress</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-5 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-slate-500">
                    Loading clearance records...
                  </td>
                </tr>
              ) : requests.length === 0 ? (
                <tr>
                  <td colSpan={7} className="p-8 text-center text-slate-500">
                    No clearance requests found for the current filter.
                  </td>
                </tr>
              ) : (
                requests.map((req) => (
                  <tr key={req.request_id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-5 font-mono font-semibold text-slate-900">
                      {req.reference_code}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{req.student_name}</div>
                      <div className="text-xs font-mono text-slate-500">{req.matric_number}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-600">{req.student_department}</td>
                    <td className="py-3 px-4">
                      <div className="text-slate-900">{req.clearance_type}</div>
                      <div className="text-xs text-slate-500">{req.session_name}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs tabular-nums text-slate-700">
                      {req.approved_count}/{req.total_units} ({req.progress_percent}%)
                    </td>
                    <td className="py-3 px-4">
                      <StatusIndicator status={req.overall_status} />
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => setSelectedReq(req)}
                        className="text-xs font-semibold text-teal-700 hover:underline"
                      >
                        Unit Breakdown
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selectedReq && (
        <section className="bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div>
              <h3 className="font-display text-base font-bold text-slate-900">
                Unit Approval Matrix — <span className="font-mono">{selectedReq.reference_code}</span>
              </h3>
              <p className="text-xs text-slate-500">
                {selectedReq.student_name} ({selectedReq.matric_number})
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedReq(null)}
              className="text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Close
            </button>
          </div>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {selectedReq.approvals.map((a) => (
              <div key={a.approval_id} className="p-3.5 border border-slate-200 rounded-md">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">{a.department_name}</span>
                  <StatusIndicator status={a.decision} />
                </div>
                <p className="text-xs text-slate-500 mt-1">
                  {a.reviewed_by_name ? `By ${a.reviewed_by_name}` : 'Unreviewed'}
                </p>
                {a.remarks && <p className="text-xs text-slate-700 mt-1.5">{a.remarks}</p>}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Departmental Breakdown & Audit Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200">
            <h2 className="font-display text-base font-bold text-slate-900">
              Unit Workload &amp; Approval Summary
            </h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4">Unit</th>
                  <th className="py-2.5 px-3 text-right">Pending</th>
                  <th className="py-2.5 px-3 text-right">Approved</th>
                  <th className="py-2.5 px-3 text-right">Correction</th>
                  <th className="py-2.5 px-4 text-right">Rejected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {unitBreakdown.map((u) => (
                  <tr key={String(u.department_id)}>
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      {String(u.department_name)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {Number(u.pending_tasks ?? 0)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                      {Number(u.approved_tasks ?? 0)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-700">
                      {Number(u.correction_tasks ?? 0)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">
                      {Number(u.rejected_tasks ?? 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-base font-bold text-slate-900">Recent Audit Logs</h2>
            <button
              type="button"
              onClick={() => onNavigate('admin-reports')}
              className="text-xs font-semibold text-teal-700 hover:underline"
            >
              Full Audit Trail
            </button>
          </div>
          <div className="divide-y divide-slate-100 space-y-3">
            {recentLogs.slice(0, 6).map((log) => (
              <div key={log.audit_id} className="pt-3 first:pt-0 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-semibold text-[#0F2544]">{log.action}</span>
                  <span className="font-mono text-slate-400">{formatDateTime(log.created_at)}</span>
                </div>
                <p className="text-slate-700 mt-0.5">{log.details}</p>
                <p className="text-slate-500 mt-0.5">
                  Actor: {log.actor_name} ({log.actor_role})
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Admin User & Role Management
// ---------------------------------------------------------------------------
function AdminUsersView({ meta }: { meta: AppMeta | null }) {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [q, setQ] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Create / Edit User state
  const [showCreate, setShowCreate] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserRow | null>(null);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formRoleId, setFormRoleId] = useState('');
  const [formDeptId, setFormDeptId] = useState('');
  const [formMatric, setFormMatric] = useState('');
  const [formFaculty, setFormFaculty] = useState(meta?.faculties?.[0] || 'School of Computing');
  const [formProgramme, setFormProgramme] = useState('B.Sc. Software Engineering');
  const [formLevel, setFormLevel] = useState('400 Level');
  const [saving, setSaving] = useState(false);

  // Status toggle confirmation
  const [toggleTarget, setToggleTarget] = useState<AdminUserRow | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [uRes, rRes, dRes] = await Promise.all([
        apiFetch<{ users: AdminUserRow[] }>(
          `/api/admin/users?q=${encodeURIComponent(q.trim())}&role=${encodeURIComponent(
            roleFilter
          )}&status=${encodeURIComponent(statusFilter)}`
        ),
        apiFetch<{ roles: RoleRow[] }>('/api/admin/roles'),
        apiFetch<{ departments: Department[] }>('/api/admin/departments'),
      ]);
      setUsers(uRes.users);
      setRoles(rRes.roles);
      setDepartments(dRes.departments);
      if (!formRoleId && rRes.roles[0]) {
        const staffRole = rRes.roles.find((r) => r.role_name === 'departmental_staff') || rRes.roles[0];
        setFormRoleId(String(staffRole.role_id));
      }
      if (!formDeptId && dRes.departments[0]) {
        setFormDeptId(String(dRes.departments[0].department_id));
      }
    } catch (err) {
      setMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load users.',
      });
    } finally {
      setLoading(false);
    }
  }, [q, roleFilter, statusFilter, formRoleId, formDeptId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const selectedRoleName =
    roles.find((r) => String(r.role_id) === formRoleId)?.role_name || '';

  function openCreate() {
    setEditingUser(null);
    setFormName('');
    setFormEmail('');
    setFormPassword('');
    const staffRole = roles.find((r) => r.role_name === 'departmental_staff') || roles[0];
    if (staffRole) setFormRoleId(String(staffRole.role_id));
    if (departments[0]) setFormDeptId(String(departments[0].department_id));
    setShowCreate(true);
  }

  function openEdit(u: AdminUserRow) {
    setEditingUser(u);
    setFormName(u.full_name);
    setFormEmail(u.email);
    setFormPassword('');
    setFormRoleId(String(u.role_id));
    setFormDeptId(u.department_id ? String(u.department_id) : '');
    setShowCreate(true);
  }

  async function handleSaveUser(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    try {
      if (editingUser) {
        await apiFetch(`/api/admin/users/${editingUser.user_id}`, {
          method: 'PUT',
          body: JSON.stringify({
            full_name: formName.trim(),
            email: formEmail.trim(),
            role_id: Number(formRoleId),
            department_id: formDeptId ? Number(formDeptId) : null,
            account_status: editingUser.account_status,
            ...(formPassword.trim() ? { password: formPassword } : {}),
          }),
        });
        setMsg({ type: 'success', text: `Updated account for ${formName}.` });
      } else {
        const createdRes = await apiFetch<{ message: string; email_queued?: boolean }>(
          '/api/admin/users',
          {
            method: 'POST',
            body: JSON.stringify({
              full_name: formName.trim(),
              email: formEmail.trim(),
              password: formPassword,
              role_id: Number(formRoleId),
              department_id: formDeptId ? Number(formDeptId) : null,
              account_status: 'active',
              ...(selectedRoleName === 'student'
                ? {
                    matric_number: formMatric.trim(),
                    faculty: formFaculty,
                    programme: formProgramme.trim(),
                    level: formLevel,
                  }
                : {}),
            }),
          }
        );
        setMsg({
          type: 'success',
          text: createdRes.email_queued
            ? `Created account for ${formEmail}. Login credentials and a password-change reminder were sent to the user's email.`
            : `Created account for ${formEmail}.`,
        });
      }
      setShowCreate(false);
      await loadData();
    } catch (err) {
      setMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to save user.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function confirmToggleStatus() {
    if (!toggleTarget) return;
    const nextStatus = toggleTarget.account_status === 'active' ? 'inactive' : 'active';
    try {
      await apiFetch(`/api/admin/users/${toggleTarget.user_id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ account_status: nextStatus }),
      });
      setMsg({
        type: 'success',
        text: `${toggleTarget.full_name} is now ${nextStatus}.`,
      });
      setToggleTarget(null);
      await loadData();
    } catch (err) {
      setToggleTarget(null);
      setMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to update account status.',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            User &amp; Role Management
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Create staff and student accounts, assign departmental units, and activate or deactivate
            access.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center gap-2 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md whitespace-nowrap"
        >
          <UserPlus className="w-4 h-4" aria-hidden="true" />
          <span>Create Account</span>
        </button>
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

      {showCreate && (
        <form
          onSubmit={handleSaveUser}
          className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="font-display text-base font-bold text-slate-900">
              {editingUser ? `Edit Account: ${editingUser.email}` : 'Create New User Account'}
            </h2>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="text-xs font-medium text-slate-500 hover:text-slate-900"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                required
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
              <input
                type="email"
                required
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {editingUser ? 'New Password (optional)' : 'Password (min 8 chars)'}
              </label>
              <input
                type="password"
                required={!editingUser}
                minLength={8}
                value={formPassword}
                onChange={(e) => setFormPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Assigned Role</label>
              <select
                value={formRoleId}
                onChange={(e) => setFormRoleId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {roles.map((r) => (
                  <option key={r.role_id} value={r.role_id}>
                    {r.display_name} ({r.role_name})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Department / Clearance Unit
              </label>
              <select
                value={formDeptId}
                onChange={(e) => setFormDeptId(e.target.value)}
                required={selectedRoleName !== 'admin'}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">None (System-wide Admin)</option>
                {departments.map((d) => (
                  <option key={d.department_id} value={d.department_id}>
                    {d.department_name} ({d.unit_type})
                  </option>
                ))}
              </select>
            </div>

            {!editingUser && selectedRoleName === 'student' && (
              <>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Matriculation Number
                  </label>
                  <input
                    type="text"
                    required
                    value={formMatric}
                    onChange={(e) => setFormMatric(e.target.value)}
                    placeholder="2023/A/SENG/0999"
                    className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Faculty</label>
                  <input
                    type="text"
                    required
                    value={formFaculty}
                    onChange={(e) => setFormFaculty(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Programme</label>
                  <input
                    type="text"
                    required
                    value={formProgramme}
                    onChange={(e) => setFormProgramme(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Level</label>
                  <input
                    type="text"
                    required
                    value={formLevel}
                    onChange={(e) => setFormLevel(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
                  />
                </div>
              </>
            )}
          </div>

          {!editingUser && (
            <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
              {meta?.email_configured
                ? "Upon creation, the user's login email and temporary password will be emailed automatically with a security notice to change their password after signing in."
                : 'SMTP is not configured; an in-app security notice will still prompt the user to change their password upon signing in.'}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-4 py-2 text-sm text-slate-700 border border-slate-300 rounded-md"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-semibold text-white bg-[#0F2544] hover:bg-[#16345E] rounded-md"
            >
              {saving ? 'Saving...' : editingUser ? 'Update Account' : 'Create Account'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Filter */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by name, email, or matric number..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="all">All Roles</option>
          {roles.map((r) => (
            <option key={r.role_id} value={r.role_name}>
              {r.display_name}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="all">All Account Statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      {/* Users Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-5">User</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Assigned Unit / Dept</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Last Login</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={6} className="p-6 text-center text-slate-500">
                    Loading user accounts...
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-slate-500">
                    No matching accounts found.
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.user_id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-5">
                      <div className="font-semibold text-slate-900">{u.full_name}</div>
                      <div className="text-xs text-slate-500">
                        {u.email}
                        {u.matric_number ? ` · ${u.matric_number}` : ''}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-700">{u.role_display_name}</td>
                    <td className="py-3 px-4 text-slate-600">
                      {u.department_name || <span className="text-slate-400">System-wide</span>}
                    </td>
                    <td className="py-3 px-4">
                      <StatusIndicator status={u.account_status} />
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-500">
                      {formatDateTime(u.last_login_at)}
                    </td>
                    <td className="py-3 px-5 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openEdit(u)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => setToggleTarget(u)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border ${
                          u.account_status === 'active'
                            ? 'text-red-700 border-red-200 hover:bg-red-50'
                            : 'text-emerald-700 border-emerald-200 hover:bg-emerald-50'
                        }`}
                      >
                        {u.account_status === 'active' ? (
                          <>
                            <UserX className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Deactivate</span>
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Activate</span>
                          </>
                        )}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmModal
        open={toggleTarget !== null}
        title={
          toggleTarget?.account_status === 'active'
            ? 'Deactivate User Account'
            : 'Activate User Account'
        }
        message={
          toggleTarget?.account_status === 'active'
            ? `Deactivating ${toggleTarget?.full_name} will immediately revoke active sessions and prevent sign-in.`
            : `Restore portal access for ${toggleTarget?.full_name}?`
        }
        confirmLabel={
          toggleTarget?.account_status === 'active' ? 'Deactivate Account' : 'Activate Account'
        }
        variant={toggleTarget?.account_status === 'active' ? 'danger' : 'primary'}
        onConfirm={confirmToggleStatus}
        onCancel={() => setToggleTarget(null)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Admin Departments & Academic Sessions Management
// ---------------------------------------------------------------------------
function AdminDepartmentsView({
  meta,
  onMetaChanged,
}: {
  meta: AppMeta | null;
  onMetaChanged: () => void;
}) {
  const [departments, setDepartments] = useState<Department[]>([]);
  const [sessions, setSessions] = useState<ClearanceSession[]>([]);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Department form
  const [deptName, setDeptName] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [unitType, setUnitType] = useState<'academic' | 'administrative'>('academic');
  const [faculty, setFaculty] = useState(meta?.faculties?.[0] || 'School of Computing');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [isClearanceUnit, setIsClearanceUnit] = useState(false);

  // Session form
  const [sessionName, setSessionName] = useState('');

  const loadAll = useCallback(async () => {
    const [dRes, sRes] = await Promise.all([
      apiFetch<{ departments: Department[] }>('/api/admin/departments'),
      apiFetch<{ sessions: ClearanceSession[] }>('/api/admin/sessions'),
    ]);
    setDepartments(dRes.departments);
    setSessions(sRes.sessions);
  }, []);

  useEffect(() => {
    loadAll().catch(() => {});
  }, [loadAll]);

  async function handleAddDept(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await apiFetch('/api/admin/departments', {
        method: 'POST',
        body: JSON.stringify({
          department_name: deptName.trim(),
          department_code: deptCode.trim(),
          unit_type: unitType,
          faculty: faculty.trim(),
          location: location.trim(),
          description: description.trim(),
          is_clearance_unit: unitType === 'administrative' ? true : isClearanceUnit,
        }),
      });
      setDeptName('');
      setDeptCode('');
      setLocation('');
      setDescription('');
      setMsg({ type: 'success', text: 'Department / clearance unit created.' });
      await loadAll();
      onMetaChanged();
    } catch (err) {
      setMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to create department.',
      });
    }
  }

  async function toggleDeptFlag(dept: Department, field: 'is_clearance_unit' | 'is_active') {
    try {
      await apiFetch(`/api/admin/departments/${dept.department_id}`, {
        method: 'PUT',
        body: JSON.stringify({
          [field]: dept[field] === 1 ? 0 : 1,
        }),
      });
      await loadAll();
      onMetaChanged();
    } catch (err) {
      setMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to update department.',
      });
    }
  }

  async function handleAddSession(e: FormEvent) {
    e.preventDefault();
    if (!sessionName.trim()) return;
    try {
      await apiFetch('/api/admin/sessions', {
        method: 'POST',
        body: JSON.stringify({ session_name: sessionName.trim(), is_active: true }),
      });
      setSessionName('');
      setMsg({ type: 'success', text: 'Academic clearance session added.' });
      await loadAll();
    } catch (err) {
      setMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to create session.',
      });
    }
  }

  async function toggleSession(s: ClearanceSession) {
    await apiFetch(`/api/admin/sessions/${s.session_id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: s.is_active !== 1 }),
    });
    await loadAll();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Departments, Clearance Units &amp; Sessions
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Configure academic departments, mandatory administrative clearance units, and active
          academic sessions.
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

      {/* Add Department Form */}
      <form
        onSubmit={handleAddDept}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
      >
        <h2 className="font-display text-base font-bold text-slate-900 flex items-center gap-2">
          <Building2 className="w-4 h-4 text-teal-700" aria-hidden="true" />
          <span>Add Department or Clearance Unit</span>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Unit Name</label>
            <input
              type="text"
              required
              value={deptName}
              onChange={(e) => setDeptName(e.target.value)}
              placeholder="e.g. Sports & Recreation Unit"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Unit Code</label>
            <input
              type="text"
              required
              value={deptCode}
              onChange={(e) => setDeptCode(e.target.value)}
              placeholder="e.g. SPRT"
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Unit Type</label>
            <select
              value={unitType}
              onChange={(e) => setUnitType(e.target.value as 'academic' | 'administrative')}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="academic">Academic Department</option>
              <option value="administrative">Administrative Clearance Unit</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Faculty / Division</label>
            <input
              type="text"
              value={faculty}
              onChange={(e) => setFaculty(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Campus Location</label>
            <input
              type="text"
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. Senate Building, Room 210"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Scope of clearance verification"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={unitType === 'administrative' ? true : isClearanceUnit}
              disabled={unitType === 'administrative'}
              onChange={(e) => setIsClearanceUnit(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Mandatory university-wide clearance unit for every student submission</span>
          </label>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Add Unit</span>
          </button>
        </div>
      </form>

      {/* Departments Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-5">Department / Unit</th>
                <th className="py-3 px-4">Code</th>
                <th className="py-3 px-4">Type &amp; Faculty</th>
                <th className="py-3 px-4">Mandatory Unit</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {departments.map((d) => (
                <tr key={d.department_id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-5">
                    <div className="font-semibold text-slate-900">{d.department_name}</div>
                    <div className="text-xs text-slate-500">{d.location}</div>
                  </td>
                  <td className="py-3 px-4 font-mono text-xs text-slate-700">
                    {d.department_code}
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    <span className="capitalize font-medium text-slate-800">{d.unit_type}</span>
                    {d.faculty ? ` · ${d.faculty}` : ''}
                  </td>
                  <td className="py-3 px-4 text-xs">
                    <button
                      type="button"
                      onClick={() => toggleDeptFlag(d, 'is_clearance_unit')}
                      className="text-teal-700 hover:underline font-medium"
                    >
                      {d.is_clearance_unit === 1 ? 'Yes (All Students)' : 'Academic Dept Only'}
                    </button>
                  </td>
                  <td className="py-3 px-4">
                    <StatusIndicator status={d.is_active === 1 ? 'active' : 'inactive'} />
                  </td>
                  <td className="py-3 px-5 text-right">
                    <button
                      type="button"
                      onClick={() => toggleDeptFlag(d, 'is_active')}
                      className="px-2.5 py-1 text-xs font-medium border border-slate-300 rounded-md hover:bg-slate-50"
                    >
                      {d.is_active === 1 ? 'Disable' : 'Enable'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Sessions Panel */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">
              Academic Clearance Sessions
            </h2>
            <p className="text-xs text-slate-500">
              Students can submit one active application per clearance type in an open session.
            </p>
          </div>
          <form onSubmit={handleAddSession} className="flex items-center gap-2">
            <input
              type="text"
              value={sessionName}
              onChange={(e) => setSessionName(e.target.value)}
              placeholder="e.g. 2027/2028 Academic Session"
              className="px-3 py-1.5 text-sm border border-slate-300 rounded-md"
            />
            <button
              type="submit"
              className="px-3.5 py-1.5 bg-[#0F2544] text-white text-xs font-semibold rounded-md whitespace-nowrap"
            >
              Add Session
            </button>
          </form>
        </div>

        <div className="divide-y divide-slate-100">
          {sessions.map((s) => (
            <div key={s.session_id} className="py-3 flex items-center justify-between gap-4 text-sm">
              <div>
                <span className="font-medium text-slate-900">{s.session_name}</span>
                <span className="ml-3">
                  <StatusIndicator status={s.is_active === 1 ? 'active' : 'inactive'} />
                </span>
              </div>
              <button
                type="button"
                onClick={() => toggleSession(s)}
                className="px-3 py-1 text-xs font-medium border border-slate-300 rounded-md hover:bg-slate-50"
              >
                {s.is_active === 1 ? 'Close Session' : 'Reopen Session'}
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Admin Clearance Requirements Configuration
// ---------------------------------------------------------------------------
function AdminRequirementsView({ meta }: { meta: AppMeta | null }) {
  const [requirements, setRequirements] = useState<ClearanceRequirement[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [deptId, setDeptId] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [clearanceType, setClearanceType] = useState('All');
  const [requiresDoc, setRequiresDoc] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    const [rRes, dRes] = await Promise.all([
      apiFetch<{ requirements: ClearanceRequirement[] }>('/api/admin/requirements'),
      apiFetch<{ departments: Department[] }>('/api/admin/departments'),
    ]);
    setRequirements(rRes.requirements);
    setDepartments(dRes.departments);
    if (!deptId && dRes.departments[0]) {
      setDeptId(String(dRes.departments[0].department_id));
    }
  }, [deptId]);

  useEffect(() => {
    loadAll().catch(() => {});
  }, [loadAll]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    await apiFetch('/api/admin/requirements', {
      method: 'POST',
      body: JSON.stringify({
        department_id: Number(deptId),
        title: title.trim(),
        description: description.trim(),
        clearance_type: clearanceType,
        requires_document: requiresDoc,
        is_mandatory: true,
      }),
    });
    setTitle('');
    setDescription('');
    setRequiresDoc(false);
    setMsg('Clearance requirement added.');
    await loadAll();
  }

  async function confirmDelete() {
    if (!deleteId) return;
    await apiFetch(`/api/admin/requirements/${deleteId}`, { method: 'DELETE' });
    setDeleteId(null);
    await loadAll();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Clearance Requirements Configuration
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Define mandatory obligations and supporting document rules for each university unit.
        </p>
      </div>

      {msg && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-md text-sm text-emerald-800">
          {msg}
        </div>
      )}

      <form
        onSubmit={handleCreate}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
      >
        <h2 className="font-display text-base font-bold text-slate-900">Add Requirement Rule</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Unit / Dept</label>
            <select
              value={deptId}
              onChange={(e) => setDeptId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              {departments.map((d) => (
                <option key={d.department_id} value={d.department_id}>
                  {d.department_name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Requirement Title
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Convocation Gown Return"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Clearance Type</label>
            <select
              value={clearanceType}
              onChange={(e) => setClearanceType(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="All">All Clearance Types</option>
              {(meta?.clearance_types || []).map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
          <input
            type="text"
            required
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe what the student must submit or verify."
            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={requiresDoc}
              onChange={(e) => setRequiresDoc(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Requires supporting document upload from student</span>
          </label>
          <button
            type="submit"
            className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md"
          >
            Add Requirement
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                <th className="py-3 px-5">Unit / Department</th>
                <th className="py-3 px-4">Requirement</th>
                <th className="py-3 px-4">Scope</th>
                <th className="py-3 px-4">Evidence</th>
                <th className="py-3 px-5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requirements.map((req) => (
                <tr key={req.requirement_id} className="hover:bg-slate-50/70">
                  <td className="py-3 px-5 font-medium text-slate-900">{req.department_name}</td>
                  <td className="py-3 px-4">
                    <div className="font-medium text-slate-900">{req.title}</div>
                    <div className="text-xs text-slate-500">{req.description}</div>
                  </td>
                  <td className="py-3 px-4 text-xs text-slate-600">{req.clearance_type}</td>
                  <td className="py-3 px-4 text-xs text-slate-600">
                    {req.requires_document === 1 ? 'Document upload' : 'Officer verification'}
                  </td>
                  <td className="py-3 px-5 text-right">
                    <button
                      type="button"
                      onClick={() => setDeleteId(req.requirement_id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:underline"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Delete</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmModal
        open={deleteId !== null}
        title="Delete Clearance Requirement"
        message="Remove this requirement rule from the clearance checklist?"
        confirmLabel="Delete"
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteId(null)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Admin Reports, Audit Logs & Institution Adaptation Settings
// ---------------------------------------------------------------------------
function AdminReportsView({
  meta,
  onMetaChanged,
}: {
  meta: AppMeta | null;
  onMetaChanged: () => void;
}) {
  const [summary, setSummary] = useState<{
    by_status: Array<{ overall_status: string; count: number }>;
    by_session: Array<Record<string, unknown>>;
    by_department: Array<Record<string, unknown>>;
    by_faculty: Array<Record<string, unknown>>;
  } | null>(null);
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [logQuery, setLogQuery] = useState('');
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [testEmailTo, setTestEmailTo] = useState('');
  const [sendingTestEmail, setSendingTestEmail] = useState(false);
  const [emailStatusMsg, setEmailStatusMsg] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [confirmCleanse, setConfirmCleanse] = useState(false);
  const [cleansing, setCleansing] = useState(false);

  const loadData = useCallback(async () => {
    const [rep, audit, cfg] = await Promise.all([
      apiFetch<typeof summary>('/api/admin/reports/summary'),
      apiFetch<{ logs: AuditLogItem[] }>(
        `/api/admin/audit-logs?q=${encodeURIComponent(logQuery.trim())}`
      ),
      apiFetch<{ settings: Record<string, string> }>('/api/admin/settings'),
    ]);
    setSummary(rep);
    setLogs(audit.logs);
    setSettings(cfg.settings);
  }, [logQuery]);

  useEffect(() => {
    loadData().catch(() => {});
  }, [loadData]);

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setMsg(null);
    await apiFetch('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(settings),
    });
    setMsg('Institution profile updated successfully.');
    onMetaChanged();
  }

  async function handleSendTestEmail(e: FormEvent) {
    e.preventDefault();
    setEmailStatusMsg(null);
    setSendingTestEmail(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/email/test', {
        method: 'POST',
        body: JSON.stringify({ to_email: testEmailTo.trim() }),
      });
      setEmailStatusMsg({ type: 'success', text: res.message });
      loadData().catch(() => {});
    } catch (err) {
      setEmailStatusMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to send test email.',
      });
    } finally {
      setSendingTestEmail(false);
    }
  }

  async function handleCleanseDatabase() {
    setCleansing(true);
    setMsg(null);
    try {
      const res = await apiFetch<{ message: string; token?: string }>(
        '/api/admin/database/cleanse',
        {
          method: 'POST',
          body: JSON.stringify({ confirm: 'CLEANSE_DATABASE' }),
        }
      );
      if (res.token) {
        setAuthToken(res.token);
      }
      setConfirmCleanse(false);
      setMsg(res.message);
      await loadData();
      onMetaChanged();
    } catch (err) {
      setConfirmCleanse(false);
      setMsg(err instanceof ApiError ? err.message : 'Unable to cleanse database.');
    } finally {
      setCleansing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Reports, Audit Logs &amp; Institution Settings
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Export institutional clearance records, audit every system decision, or adapt branding.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            downloadAuthenticatedFile('/api/admin/reports/export', 'clearance_report.csv')
          }
          className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F2544] hover:bg-[#16345E] text-white text-sm font-semibold rounded-md whitespace-nowrap"
        >
          <Download className="w-4 h-4" aria-hidden="true" />
          <span>Export CSV Report</span>
        </button>
      </div>

      {msg && (
        <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-md text-sm text-emerald-800">
          {msg}
        </div>
      )}

      {/* Report Tables */}
      {summary && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-teal-700" aria-hidden="true" />
              <h2 className="font-display text-sm font-bold text-slate-900">
                Clearance Summary by Academic Session
              </h2>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4">Session</th>
                  <th className="py-2.5 px-3 text-right">Total</th>
                  <th className="py-2.5 px-3 text-right">Approved</th>
                  <th className="py-2.5 px-3 text-right">Open</th>
                  <th className="py-2.5 px-4 text-right">Rejected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.by_session.map((row) => (
                  <tr key={String(row.session_name)}>
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      {String(row.session_name)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {Number(row.total ?? 0)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                      {Number(row.approved ?? 0)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-teal-700">
                      {Number(row.open_requests ?? 0)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">
                      {Number(row.rejected ?? 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200">
              <h2 className="font-display text-sm font-bold text-slate-900">
                Clearance Summary by Faculty / School
              </h2>
            </div>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-4">Faculty</th>
                  <th className="py-2.5 px-3 text-right">Requests</th>
                  <th className="py-2.5 px-3 text-right">Approved</th>
                  <th className="py-2.5 px-4 text-right">Rejected</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {summary.by_faculty.map((row) => (
                  <tr key={String(row.faculty)}>
                    <td className="py-2.5 px-4 font-medium text-slate-900">
                      {String(row.faculty)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {Number(row.total_requests ?? 0)}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-700">
                      {Number(row.approved ?? 0)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-red-700">
                      {Number(row.rejected ?? 0)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* Institution Adaptability Settings */}
      <form
        onSubmit={handleSaveSettings}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
      >
        <div className="flex items-center gap-2">
          <Settings2 className="w-4 h-4 text-teal-700" aria-hidden="true" />
          <h2 className="font-display text-base font-bold text-slate-900">
            University Profile Configuration (Multi-Institution Adaptability)
          </h2>
        </div>
        <p className="text-xs text-slate-500">
          Demonstrated with MIVA Open University. Administrators can adapt institution branding,
          reference prefixes, and certificate headers for Nigerian universities such as Bayero
          University Kano, Federal University Dutse, or Al-Qalam University.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Institution Name
            </label>
            <input
              type="text"
              value={settings.institution_name || ''}
              onChange={(e) =>
                setSettings((s) => ({ ...s, institution_name: e.target.value }))
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Short Code (Ref Prefix)
            </label>
            <input
              type="text"
              value={settings.institution_short || ''}
              onChange={(e) =>
                setSettings((s) => ({ ...s, institution_short: e.target.value }))
              }
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Campus / Address
            </label>
            <input
              type="text"
              value={settings.institution_address || ''}
              onChange={(e) =>
                setSettings((s) => ({ ...s, institution_address: e.target.value }))
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Signatory Title
            </label>
            <input
              type="text"
              value={settings.registrar_name || ''}
              onChange={(e) => setSettings((s) => ({ ...s, registrar_name: e.target.value }))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md"
          >
            Save Institution Settings
          </button>
        </div>
      </form>

      {/* SMTP Email Notification Delivery Verification */}
      <form
        onSubmit={handleSendTestEmail}
        className="bg-white border border-slate-200 rounded-lg p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="w-4 h-4 text-[#0F2544]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Email Notification Delivery (SMTP / Gmail App Password)
            </h2>
          </div>
          <span
            className={`inline-flex items-center px-2.5 py-0.5 rounded text-xs font-semibold border ${
              meta?.email_configured
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
            }`}
          >
            {meta?.email_transport || 'In-App Only (SMTP Not Configured)'}
          </span>
        </div>

        <p className="text-xs text-slate-500">
          Automated emails are triggered after account registration, clearance submission,
          corrections resubmission, departmental review decisions, and final approval. Configure{' '}
          <span className="font-mono text-slate-700">SMTP_USER</span> and{' '}
          <span className="font-mono text-slate-700">SMTP_PASS</span> (16-character Gmail App
          Password) in server secrets — credentials are never stored in client code.
        </p>

        {emailStatusMsg && (
          <div
            role="alert"
            className={`p-3 rounded-md border text-xs ${
              emailStatusMsg.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-800'
            }`}
          >
            {emailStatusMsg.text}
          </div>
        )}

        <div className="flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="flex-1">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Test Recipient Email Address
            </label>
            <input
              type="email"
              required
              value={testEmailTo}
              onChange={(e) => setTestEmailTo(e.target.value)}
              placeholder="e.g. yourname@gmail.com"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <button
            type="submit"
            disabled={sendingTestEmail}
            className="px-4 py-2 bg-[#0F2544] hover:bg-[#16345E] disabled:opacity-60 text-white text-sm font-semibold rounded-md whitespace-nowrap"
          >
            {sendingTestEmail ? 'Sending...' : 'Send Test Email'}
          </button>
        </div>
      </form>

      {/* Full Audit Log Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 text-[#0F2544]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900">System Audit Trail</h2>
          </div>
          <input
            type="search"
            value={logQuery}
            onChange={(e) => setLogQuery(e.target.value)}
            placeholder="Filter audit logs by actor or action..."
            className="px-3 py-1.5 text-sm border border-slate-300 rounded-md sm:w-72"
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <th className="py-2.5 px-5">Timestamp</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-5">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.map((log) => (
                <tr key={log.audit_id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-5 font-mono text-slate-500 whitespace-nowrap">
                    {formatDateTime(log.created_at)}
                  </td>
                  <td className="py-2.5 px-4 font-medium text-slate-900">
                    {log.actor_name}{' '}
                    <span className="text-slate-500 font-normal">({log.actor_role})</span>
                  </td>
                  <td className="py-2.5 px-4 font-mono font-semibold text-[#0F2544]">
                    {log.action}
                  </td>
                  <td className="py-2.5 px-5 text-slate-700">{log.details}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Cleanse Test Data & Restore Seeded Baseline */}
      <section className="bg-white border border-red-200 rounded-lg p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-red-700" aria-hidden="true" />
            <h2 className="font-display text-base font-bold text-slate-900">
              Cleanse Test Accounts &amp; Reset Database Baseline
            </h2>
          </div>
          <p className="text-xs text-slate-600">
            Removes all test-created users, test clearance requests, uploaded test documents, and
            logs, restoring only the 10 seeded demonstration accounts and initial baseline records.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setConfirmCleanse(true)}
          className="px-4 py-2 bg-red-700 hover:bg-red-800 text-white text-xs font-semibold rounded-md whitespace-nowrap shrink-0"
        >
          Cleanse Test Data
        </button>
      </section>

      <ConfirmModal
        open={confirmCleanse}
        title="Cleanse Test Accounts & Database"
        message="This will permanently delete all non-seeded test accounts, test clearance applications, uploaded files, notifications, and logs, keeping only the 10 seeded demonstration accounts. Continue?"
        confirmLabel="Yes, Cleanse Database"
        variant="danger"
        busy={cleansing}
        onConfirm={handleCleanseDatabase}
        onCancel={() => setConfirmCleanse(false)}
      />
    </div>
  );
}

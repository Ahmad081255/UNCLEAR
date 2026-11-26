import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileSearch,
  Search,
  XCircle,
} from 'lucide-react';
import { ApiError, apiFetch, downloadAuthenticatedFile } from '../api.ts';
import type {
  AppMeta,
  ClearanceApproval,
  ClearanceRequest,
  ClearanceRequirement,
  ClearanceSession,
  PageId,
  StaffAssignedTask,
  UserProfile,
} from '../types.ts';
import { ConfirmModal } from './ConfirmModal.tsx';
import { StatusIndicator, formatBytes, formatDateTime } from './StatusBadge.tsx';

interface StaffViewsProps {
  page: PageId;
  user: UserProfile;
  meta?: AppMeta | null;
  selectedApprovalId: number | null;
  onSelectApproval: (approvalId: number) => void;
  onNavigate: (page: PageId) => void;
}

export function StaffViews({
  page,
  user,
  meta,
  selectedApprovalId,
  onSelectApproval,
  onNavigate,
}: StaffViewsProps) {
  if (page === 'staff-review' && selectedApprovalId) {
    return (
      <StaffReviewDetailView
        approvalId={selectedApprovalId}
        user={user}
        meta={meta}
        onBack={() => onNavigate('staff-requests')}
      />
    );
  }

  if (page === 'staff-requests') {
    return (
      <StaffAssignedRequestsView
        user={user}
        onOpenApproval={(id) => {
          onSelectApproval(id);
          onNavigate('staff-review');
        }}
      />
    );
  }

  return (
    <StaffDashboardView
      user={user}
      onOpenApproval={(id) => {
        onSelectApproval(id);
        onNavigate('staff-review');
      }}
      onViewAll={() => onNavigate('staff-requests')}
    />
  );
}

// ---------------------------------------------------------------------------
// Staff Dashboard
// ---------------------------------------------------------------------------
function StaffDashboardView({
  user,
  onOpenApproval,
  onViewAll,
}: {
  user: UserProfile;
  onOpenApproval: (approvalId: number) => void;
  onViewAll: () => void;
}) {
  const [counts, setCounts] = useState({
    total: 0,
    pending: 0,
    approved: 0,
    rejected: 0,
    correction_required: 0,
  });
  const [tasks, setTasks] = useState<StaffAssignedTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    apiFetch<{ counts: typeof counts; recent_tasks: StaffAssignedTask[] }>('/api/staff/dashboard')
      .then((res) => {
        setCounts(res.counts);
        setTasks(res.recent_tasks);
      })
      .catch((err) => {
        setError(err instanceof ApiError ? err.message : 'Unable to load staff dashboard.');
      })
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Departmental Clearance Desk
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {user.department_name || 'Unassigned Unit'} <span aria-hidden="true">·</span>{' '}
            {user.full_name} ({user.role_display_name})
          </p>
        </div>

        <button
          type="button"
          onClick={onViewAll}
          className="px-4 py-2 bg-[#0F2544] hover:bg-[#16345E] text-white text-sm font-semibold rounded-md whitespace-nowrap"
        >
          View All Assigned Requests
        </button>
      </div>

      {error && (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
          {error}
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Pending Review</p>
          <p className="font-mono text-2xl font-bold text-teal-700 mt-2 tabular-nums">
            {counts.pending}
          </p>
          <p className="text-xs text-slate-500 mt-1">Awaiting your unit decision</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Approved by Unit</p>
          <p className="font-mono text-2xl font-bold text-emerald-700 mt-2 tabular-nums">
            {counts.approved}
          </p>
          <p className="text-xs text-slate-500 mt-1">Cleared by {user.department_code}</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Corrections Requested</p>
          <p className="font-mono text-2xl font-bold text-amber-700 mt-2 tabular-nums">
            {counts.correction_required}
          </p>
          <p className="text-xs text-slate-500 mt-1">Returned to student</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Rejected by Unit</p>
          <p className="font-mono text-2xl font-bold text-red-700 mt-2 tabular-nums">
            {counts.rejected}
          </p>
          <p className="text-xs text-slate-500 mt-1">Total assigned: {counts.total}</p>
        </div>
      </div>

      {/* Queue Table */}
      <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="font-display text-base font-bold text-slate-900">
            Assigned Clearance Queue ({user.department_name})
          </h2>
          <button
            type="button"
            onClick={onViewAll}
            className="text-xs font-semibold text-teal-700 hover:underline"
          >
            Search &amp; Filter Queue
          </button>
        </div>

        {loading ? (
          <div className="p-8 space-y-3">
            <div className="h-6 bg-slate-100 rounded animate-pulse" />
            <div className="h-6 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : tasks.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No clearance requests have been assigned to {user.department_name} yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-5">Reference</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4">Matric No.</th>
                  <th className="py-3 px-4">Programme</th>
                  <th className="py-3 px-4">Unit Decision</th>
                  <th className="py-3 px-4">Submitted</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {tasks.map((task) => (
                  <tr key={task.approval_id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-5 font-mono font-semibold text-slate-900">
                      {task.reference_code}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{task.student_name}</div>
                      <div className="text-xs text-slate-500">{task.student_department}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-700">
                      {task.matric_number}
                    </td>
                    <td className="py-3 px-4 text-slate-600">
                      {task.programme} ({task.level})
                    </td>
                    <td className="py-3 px-4">
                      <StatusIndicator status={task.decision} />
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-500">
                      {formatDateTime(task.submitted_at)}
                    </td>
                    <td className="py-3 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenApproval(task.approval_id)}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md whitespace-nowrap"
                      >
                        {task.decision === 'pending' ? 'Review' : 'View / Update'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Assigned Requests List with Search & Filters
// ---------------------------------------------------------------------------
function StaffAssignedRequestsView({
  user,
  onOpenApproval,
}: {
  user: UserProfile;
  onOpenApproval: (approvalId: number) => void;
}) {
  const [tasks, setTasks] = useState<StaffAssignedTask[]>([]);
  const [sessions, setSessions] = useState<ClearanceSession[]>([]);
  const [q, setQ] = useState('');
  const [decision, setDecision] = useState('all');
  const [sessionId, setSessionId] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set('q', q.trim());
      if (decision !== 'all') params.set('decision', decision);
      if (sessionId !== 'all') params.set('session_id', sessionId);

      const res = await apiFetch<{ requests: StaffAssignedTask[] }>(
        `/api/staff/requests?${params.toString()}`
      );
      setTasks(res.requests);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load assigned requests.');
    } finally {
      setLoading(false);
    }
  }, [q, decision, sessionId]);

  useEffect(() => {
    apiFetch<{ sessions: ClearanceSession[] }>('/api/sessions/active')
      .then((res) => setSessions(res.sessions))
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadTasks();
  }, [loadTasks]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          Assigned Clearance Requests
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Showing requests assigned exclusively to{' '}
          <span className="font-semibold text-slate-900">{user.department_name}</span>.
        </p>
      </div>

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col md:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by student name, matric number, or reference code..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
          />
        </div>

        <select
          value={decision}
          onChange={(e) => setDecision(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="all">All Unit Decisions</option>
          <option value="pending">Pending Review</option>
          <option value="approved">Approved</option>
          <option value="correction_required">Correction Required</option>
          <option value="rejected">Rejected</option>
        </select>

        <select
          value={sessionId}
          onChange={(e) => setSessionId(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="all">All Sessions</option>
          {sessions.map((s) => (
            <option key={s.session_id} value={s.session_id}>
              {s.session_name}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            <div className="h-6 bg-slate-100 rounded animate-pulse" />
            <div className="h-6 bg-slate-100 rounded animate-pulse" />
          </div>
        ) : tasks.length === 0 ? (
          <div className="p-10 text-center">
            <FileSearch className="w-9 h-9 text-slate-400 mx-auto mb-2" aria-hidden="true" />
            <p className="text-sm font-medium text-slate-900">No matching clearance tasks</p>
            <p className="text-xs text-slate-500 mt-1">
              Try adjusting your search query or decision filter.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-5">Reference</th>
                  <th className="py-3 px-4">Student &amp; Dept</th>
                  <th className="py-3 px-4">Matric No.</th>
                  <th className="py-3 px-4">Type &amp; Session</th>
                  <th className="py-3 px-4">Unit Decision</th>
                  <th className="py-3 px-4">Reviewed By</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {tasks.map((task) => (
                  <tr key={task.approval_id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-5 font-mono font-semibold text-slate-900">
                      {task.reference_code}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-slate-900">{task.student_name}</div>
                      <div className="text-xs text-slate-500">{task.student_department}</div>
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-700">
                      {task.matric_number}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="text-slate-900">{task.clearance_type}</div>
                      <div className="text-xs text-slate-500">{task.session_name}</div>
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusIndicator status={task.decision} />
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600">
                      {task.reviewed_by_name || '—'}
                      {task.reviewed_at && (
                        <span className="block font-mono text-slate-400">
                          {formatDateTime(task.reviewed_at)}
                        </span>
                      )}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenApproval(task.approval_id)}
                        className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F2544] hover:bg-[#16345E] rounded-md whitespace-nowrap"
                      >
                        Review Details
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Request Review Detail View
// ---------------------------------------------------------------------------
function StaffReviewDetailView({
  approvalId,
  user,
  meta,
  onBack,
}: {
  approvalId: number;
  user: UserProfile;
  meta?: AppMeta | null;
  onBack: () => void;
}) {
  const [approval, setApproval] = useState<ClearanceApproval | null>(null);
  const [requestDetail, setRequestDetail] = useState<ClearanceRequest | null>(null);
  const [requirements, setRequirements] = useState<ClearanceRequirement[]>([]);
  const [remarks, setRemarks] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const [pendingDecision, setPendingDecision] = useState<
    'approved' | 'rejected' | 'correction_required' | null
  >(null);
  const [submitting, setSubmitting] = useState(false);

  const loadDetail = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{
        approval: ClearanceApproval;
        request: ClearanceRequest;
        unit_requirements: ClearanceRequirement[];
      }>(`/api/staff/requests/${approvalId}`);
      setApproval(res.approval);
      setRequestDetail(res.request);
      setRequirements(res.unit_requirements);
      setRemarks(res.approval.remarks || '');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load request review details.');
    } finally {
      setLoading(false);
    }
  }, [approvalId]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  function initiateDecision(decision: 'approved' | 'rejected' | 'correction_required') {
    setError(null);
    if ((decision === 'rejected' || decision === 'correction_required') && remarks.trim().length < 5) {
      setError(
        decision === 'rejected'
          ? 'Please enter a mandatory rejection reason (minimum 5 characters) before rejecting.'
          : 'Please describe the required corrections (minimum 5 characters).'
      );
      return;
    }
    setPendingDecision(decision);
  }

  async function confirmDecision() {
    if (!pendingDecision) return;
    setSubmitting(true);
    setError(null);
    setActionMsg(null);
    try {
      const res = await apiFetch<{
        message: string;
        overall_status: string;
        request: ClearanceRequest;
      }>(`/api/staff/requests/${approvalId}/review`, {
        method: 'POST',
        body: JSON.stringify({
          decision: pendingDecision,
          remarks: remarks.trim(),
        }),
      });
      setPendingDecision(null);
      const emailHint = meta?.email_configured ? ' An email notice was queued to the student.' : '';
      setActionMsg(
        `${res.message} Overall request status is now ${res.overall_status.replace('_', ' ')}.${emailHint}`
      );
      await loadDetail();
    } catch (err) {
      setPendingDecision(null);
      setError(err instanceof ApiError ? err.message : 'Failed to record clearance decision.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 hover:text-slate-900"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Assigned Requests</span>
        </button>
        <span className="text-xs font-medium text-slate-500">
          Reviewing as {user.department_name}
        </span>
      </div>

      {error && (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
          {error}
        </div>
      )}
      {actionMsg && (
        <div
          role="status"
          className="p-4 bg-emerald-50 border border-emerald-200 rounded-md text-sm text-emerald-800"
        >
          <span>{actionMsg}</span>
        </div>
      )}

      {loading || !requestDetail || !approval ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8">
          <div className="h-6 w-64 bg-slate-200 rounded animate-pulse mb-4" />
          <div className="h-40 bg-slate-100 rounded animate-pulse" />
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left 7 Columns: Student Info, Documents, Other Units */}
          <div className="lg:col-span-7 space-y-6">
            <section className="bg-white border border-slate-200 rounded-lg p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200">
                <div>
                  <h1 className="font-display text-lg font-bold text-slate-900 font-mono">
                    {requestDetail.reference_code}
                  </h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {requestDetail.clearance_type} <span aria-hidden="true">·</span>{' '}
                    {requestDetail.session_name}
                  </p>
                </div>
                <StatusIndicator status={requestDetail.overall_status} />
              </div>

              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 text-sm">
                <div>
                  <dt className="text-xs text-slate-500">Student Name</dt>
                  <dd className="font-semibold text-slate-900 mt-0.5">
                    {requestDetail.student_name}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Matriculation Number</dt>
                  <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                    {requestDetail.matric_number}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Faculty / Department</dt>
                  <dd className="text-slate-800 mt-0.5">
                    {requestDetail.faculty} — {requestDetail.student_department_name}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Programme &amp; Level</dt>
                  <dd className="text-slate-800 mt-0.5">
                    {requestDetail.programme} ({requestDetail.level})
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Email &amp; Phone</dt>
                  <dd className="text-slate-800 mt-0.5">
                    {requestDetail.student_email}
                    {requestDetail.phone ? ` · ${requestDetail.phone}` : ''}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Submitted At</dt>
                  <dd className="font-mono text-xs text-slate-700 mt-0.5">
                    {formatDateTime(requestDetail.submitted_at)}
                  </dd>
                </div>
              </dl>

              <div className="mt-4 pt-4 border-t border-slate-100 text-sm">
                <p className="text-xs font-semibold text-slate-500 mb-1">Student Justification</p>
                <p className="text-slate-800">{requestDetail.justification}</p>
                {requestDetail.student_notes && (
                  <p className="text-xs text-slate-600 mt-2">
                    <span className="font-semibold">Notes: </span>
                    {requestDetail.student_notes}
                  </p>
                )}
              </div>
            </section>

            {/* Uploaded Documents */}
            <section className="bg-white border border-slate-200 rounded-lg p-6">
              <h2 className="font-display text-base font-bold text-slate-900 mb-3">
                Submitted Supporting Documents
              </h2>
              {!requestDetail.documents || requestDetail.documents.length === 0 ? (
                <p className="text-sm text-slate-500">
                  No supporting documents uploaded by the student for this request.
                </p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {requestDetail.documents.map((doc) => (
                    <div
                      key={doc.document_id}
                      className="py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {doc.document_label}
                        </p>
                        <p className="text-xs text-slate-500">
                          {doc.original_name} <span aria-hidden="true">·</span>{' '}
                          <span className="font-mono">{formatBytes(doc.file_size)}</span>
                          {doc.department_name ? ` · For ${doc.department_name}` : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          downloadAuthenticatedFile(
                            `/api/documents/${doc.document_id}/download`,
                            doc.original_name
                          ).catch((e) =>
                            setError(e instanceof Error ? e.message : 'Download failed')
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Download</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Cross-Unit Progress Overview */}
            <section className="bg-white border border-slate-200 rounded-lg p-6">
              <h2 className="font-display text-base font-bold text-slate-900 mb-3">
                All Units Status Summary (Read-Only)
              </h2>
              <div className="divide-y divide-slate-100 text-sm">
                {requestDetail.approvals.map((unit) => (
                  <div
                    key={unit.approval_id}
                    className="py-2.5 flex items-center justify-between gap-4"
                  >
                    <span
                      className={`${
                        unit.approval_id === approval.approval_id
                          ? 'font-semibold text-[#0F2544]'
                          : 'text-slate-700'
                      }`}
                    >
                      {unit.department_name}
                      {unit.approval_id === approval.approval_id ? ' (Your Unit)' : ''}
                    </span>
                    <StatusIndicator status={unit.decision} />
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* Right 5 Columns: Unit Decision Panel */}
          <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div className="pb-4 border-b border-slate-200">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-base font-bold text-slate-900">
                  {approval.department_name} Decision
                </h2>
                <StatusIndicator status={approval.decision} />
              </div>
              {approval.reviewed_by_name && (
                <p className="text-xs text-slate-500 mt-1">
                  Last reviewed by {approval.reviewed_by_name} on{' '}
                  <span className="font-mono">{formatDateTime(approval.reviewed_at)}</span>
                </p>
              )}
            </div>

            {requirements.length > 0 && (
              <div>
                <h3 className="text-xs font-semibold text-slate-700 mb-2">
                  Unit Verification Checklist
                </h3>
                <ul className="space-y-2 text-xs text-slate-600">
                  {requirements.map((req) => (
                    <li key={req.requirement_id} className="p-2.5 bg-slate-50 rounded-md">
                      <span className="font-semibold text-slate-900 block">{req.title}</span>
                      <span className="mt-0.5 block">{req.description}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div>
              <label htmlFor="review-remarks" className="block text-sm font-medium text-slate-700 mb-1.5">
                Officer Remarks / Decision Reason
              </label>
              <textarea
                id="review-remarks"
                rows={4}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Enter verification notes (mandatory when rejecting or requesting corrections)..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="space-y-2.5 pt-2">
              <button
                type="button"
                onClick={() => initiateDecision('approved')}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>Approve Clearance for {approval.department_code}</span>
              </button>

              <button
                type="button"
                onClick={() => initiateDecision('correction_required')}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold rounded-md transition-colors"
              >
                <AlertTriangle className="w-4 h-4" aria-hidden="true" />
                <span>Request Corrections from Student</span>
              </button>

              <button
                type="button"
                onClick={() => initiateDecision('rejected')}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-white hover:bg-red-50 text-red-700 border border-red-300 text-sm font-semibold rounded-md transition-colors"
              >
                <XCircle className="w-4 h-4" aria-hidden="true" />
                <span>Reject Clearance Request</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      <ConfirmModal
        open={pendingDecision !== null}
        title={
          pendingDecision === 'approved'
            ? 'Confirm Departmental Approval'
            : pendingDecision === 'correction_required'
              ? 'Confirm Correction Request'
              : 'Confirm Clearance Rejection'
        }
        message={
          pendingDecision === 'approved'
            ? `Approve ${requestDetail?.reference_code} on behalf of ${approval?.department_name}? The student will be notified immediately.`
            : pendingDecision === 'correction_required'
              ? `Return ${requestDetail?.reference_code} to the student for corrections with your remarks?`
              : `Reject ${requestDetail?.reference_code} on behalf of ${approval?.department_name}? Overall clearance status will reflect this rejection.`
        }
        confirmLabel={
          pendingDecision === 'approved'
            ? 'Confirm Approval'
            : pendingDecision === 'correction_required'
              ? 'Send Correction Request'
              : 'Confirm Rejection'
        }
        variant={pendingDecision === 'rejected' ? 'danger' : 'primary'}
        busy={submitting}
        onConfirm={confirmDecision}
        onCancel={() => setPendingDecision(null)}
      />
    </div>
  );
}

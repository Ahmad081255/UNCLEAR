import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FilePlus2,
  FileText,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { ApiError, apiFetch, downloadAuthenticatedFile } from '../api.ts';
import type {
  AppMeta,
  ClearanceRequest,
  ClearanceRequirement,
  ClearanceSession,
  PageId,
  StudentRecord,
  UserProfile,
} from '../types.ts';
import { ConfirmModal } from './ConfirmModal.tsx';
import { StatusIndicator, formatBytes, formatDateTime } from './StatusBadge.tsx';

interface StudentViewsProps {
  page: PageId;
  user: UserProfile;
  student: StudentRecord | null;
  meta: AppMeta | null;
  selectedRequestId: number | null;
  onSelectRequest: (requestId: number) => void;
  onNavigate: (page: PageId) => void;
  onProfileUpdated: (user: UserProfile, student: StudentRecord | null) => void;
  onNotifyRefresh: () => void;
}

export function StudentViews({
  page,
  user,
  student,
  meta,
  selectedRequestId,
  onSelectRequest,
  onNavigate,
  onProfileUpdated,
  onNotifyRefresh,
}: StudentViewsProps) {
  const [requests, setRequests] = useState<ClearanceRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRequests = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await apiFetch<{ requests: ClearanceRequest[] }>('/api/student/clearance-requests');
      setRequests(data.requests);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load clearance requests.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  if (page === 'student-profile') {
    return (
      <StudentProfileView
        user={user}
        student={student}
        meta={meta}
        onProfileUpdated={onProfileUpdated}
      />
    );
  }

  if (page === 'student-apply') {
    return (
      <NewClearanceView
        student={student}
        meta={meta}
        onSubmitted={(req) => {
          loadRequests();
          onNotifyRefresh();
          onSelectRequest(req.request_id);
          onNavigate('student-progress');
        }}
        onGoProfile={() => onNavigate('student-profile')}
      />
    );
  }

  if (page === 'student-progress') {
    const activeId = selectedRequestId || requests[0]?.request_id || null;
    return (
      <ClearanceProgressView
        requestId={activeId}
        requests={requests}
        meta={meta}
        onSelectRequest={onSelectRequest}
        onRefreshAll={() => {
          loadRequests();
          onNotifyRefresh();
        }}
        onNavigateApply={() => onNavigate('student-apply')}
      />
    );
  }

  if (page === 'student-history') {
    return (
      <ClearanceHistoryView
        requests={requests}
        loading={loading}
        error={error}
        onOpenRequest={(id) => {
          onSelectRequest(id);
          onNavigate('student-progress');
        }}
        onNewApplication={() => onNavigate('student-apply')}
      />
    );
  }

  // Default: Student Dashboard
  const totalCount = requests.length;
  const approvedCount = requests.filter((r) => r.overall_status === 'approved').length;
  const activeCount = requests.filter((r) =>
    ['pending', 'in_progress'].includes(r.overall_status)
  ).length;
  const attentionCount = requests.filter((r) =>
    ['correction_required', 'rejected'].includes(r.overall_status)
  ).length;
  const latestRequest = requests[0] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            Student Clearance Overview
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            {user.full_name} <span aria-hidden="true">·</span>{' '}
            <span className="font-mono">{student?.matric_number || 'Profile incomplete'}</span>{' '}
            <span aria-hidden="true">·</span> {student?.department_name || 'No department'}
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('student-profile')}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            Edit Profile
          </button>
          <button
            type="button"
            onClick={() => onNavigate('student-apply')}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors whitespace-nowrap"
          >
            <FilePlus2 className="w-4 h-4" aria-hidden="true" />
            <span>New Application</span>
          </button>
        </div>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Total Applications</p>
          <p className="font-mono text-2xl font-bold text-slate-900 mt-2 tabular-nums">
            {totalCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">Across all academic sessions</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">In Review / Pending</p>
          <p className="font-mono text-2xl font-bold text-teal-700 mt-2 tabular-nums">
            {activeCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">Awaiting departmental sign-off</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Approved Clearances</p>
          <p className="font-mono text-2xl font-bold text-emerald-700 mt-2 tabular-nums">
            {approvedCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">Eligible for printable certificate</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-5">
          <p className="text-xs font-medium text-slate-500">Corrections / Rejected</p>
          <p className="font-mono text-2xl font-bold text-amber-700 mt-2 tabular-nums">
            {attentionCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">Requires student review or action</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800">
          {error}
        </div>
      )}

      {/* Latest Request Spotlight */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
          <div className="h-5 w-48 bg-slate-200 rounded animate-pulse" />
          <div className="h-4 w-72 bg-slate-100 rounded animate-pulse" />
          <div className="h-24 w-full bg-slate-100 rounded animate-pulse" />
        </div>
      ) : latestRequest ? (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-display text-base font-bold text-slate-900">
                  Latest Request: <span className="font-mono">{latestRequest.reference_code}</span>
                </h2>
                <StatusIndicator status={latestRequest.overall_status} />
              </div>
              <p className="text-xs text-slate-500 mt-1">
                {latestRequest.clearance_type} <span aria-hidden="true">·</span>{' '}
                {latestRequest.session_name} <span aria-hidden="true">·</span> Submitted{' '}
                {formatDateTime(latestRequest.submitted_at)}
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                onSelectRequest(latestRequest.request_id);
                onNavigate('student-progress');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-[#0F2544] hover:bg-[#16345E] rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <span>Inspect &amp; Manage</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          <div className="p-6">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600 mb-2">
              <span>Unit Approval Progress</span>
              <span className="font-mono tabular-nums">
                {latestRequest.approved_count} of {latestRequest.total_units} units approved (
                {latestRequest.progress_percent}%)
              </span>
            </div>
            <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden mb-6">
              <div
                className={`h-full transition-all duration-300 ${
                  latestRequest.overall_status === 'rejected'
                    ? 'bg-red-600'
                    : latestRequest.overall_status === 'correction_required'
                      ? 'bg-amber-600'
                      : 'bg-teal-600'
                }`}
                style={{ width: `${latestRequest.progress_percent}%` }}
              />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold text-slate-500">
                    <th className="py-2.5 pr-4">Clearance Unit</th>
                    <th className="py-2.5 px-4">Decision</th>
                    <th className="py-2.5 px-4">Reviewed By</th>
                    <th className="py-2.5 pl-4">Remarks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {latestRequest.approvals.map((app) => (
                    <tr key={app.approval_id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4 font-medium text-slate-900">
                        {app.department_name}
                        <span className="block text-xs font-normal text-slate-500">
                          {app.location}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <StatusIndicator status={app.decision} />
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {app.reviewed_by_name || 'Awaiting officer'}
                        {app.reviewed_at && (
                          <span className="block text-xs font-mono text-slate-400">
                            {formatDateTime(app.reviewed_at)}
                          </span>
                        )}
                      </td>
                      <td className="py-3 pl-4 text-slate-600 max-w-md">
                        {app.remarks || <span className="text-slate-400">No remarks yet</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : (
        <section className="bg-white border border-slate-200 rounded-lg p-10 text-center">
          <FileText className="w-10 h-10 text-slate-400 mx-auto mb-3" aria-hidden="true" />
          <h2 className="font-display text-lg font-semibold text-slate-900">
            No clearance requests submitted yet
          </h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto mt-1 mb-5">
            Verify your student profile and submit your first digital clearance application to route
            approval tasks to your department, library, bursary, and student affairs.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('student-apply')}
            className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 rounded-md transition-colors"
          >
            Start Clearance Application
          </button>
        </section>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Student Profile Page
// ---------------------------------------------------------------------------
function StudentProfileView({
  user,
  student,
  meta,
  onProfileUpdated,
}: {
  user: UserProfile;
  student: StudentRecord | null;
  meta: AppMeta | null;
  onProfileUpdated: (user: UserProfile, student: StudentRecord | null) => void;
}) {
  const [fullName, setFullName] = useState(user.full_name);
  const [matricNumber, setMatricNumber] = useState(student?.matric_number || '');
  const [faculty, setFaculty] = useState(student?.faculty || meta?.faculties?.[0] || 'School of Computing');
  const [departmentId, setDepartmentId] = useState(
    student?.department_id
      ? String(student.department_id)
      : String(meta?.academic_departments?.[0]?.department_id || '')
  );
  const [programme, setProgramme] = useState(student?.programme || '');
  const [level, setLevel] = useState(student?.level || '400 Level');
  const [phone, setPhone] = useState(student?.phone || '');
  const [entryYear, setEntryYear] = useState(student?.entry_year || '');
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      const res = await apiFetch<{
        message: string;
        user: UserProfile;
        student: StudentRecord | null;
      }>('/api/student/profile', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: fullName.trim(),
          matric_number: matricNumber.trim(),
          department_id: Number(departmentId),
          faculty,
          programme: programme.trim(),
          level,
          phone: phone.trim(),
          entry_year: entryYear.trim(),
        }),
      });
      onProfileUpdated(res.user, res.student);
      setStatusMsg({ type: 'success', text: res.message });
    } catch (err) {
      setStatusMsg({
        type: 'error',
        text: err instanceof ApiError ? err.message : 'Failed to update student profile.',
      });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">Student Academic Profile</h1>
        <p className="text-sm text-slate-600 mt-1">
          Keep your biodata and academic department accurate before submitting a clearance request.
        </p>
      </div>

      {statusMsg && (
        <div
          role="alert"
          className={`p-4 rounded-md border text-sm ${
            statusMsg.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {statusMsg.text}
        </div>
      )}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Full Name</label>
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Email Address</label>
            <input
              type="email"
              disabled
              value={user.email}
              className="w-full px-3 py-2 text-sm bg-slate-50 text-slate-500 border border-slate-200 rounded-md"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Matriculation Number
            </label>
            <input
              type="text"
              required
              value={matricNumber}
              onChange={(e) => setMatricNumber(e.target.value)}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Faculty / School</label>
            <select
              value={faculty}
              onChange={(e) => setFaculty(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-700"
            >
              {(meta?.faculties || ['School of Computing']).map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Academic Department
            </label>
            <select
              value={departmentId}
              onChange={(e) => setDepartmentId(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-700"
            >
              {(meta?.academic_departments || []).map((dept) => (
                <option key={dept.department_id} value={dept.department_id}>
                  {dept.department_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Programme</label>
            <input
              type="text"
              required
              value={programme}
              onChange={(e) => setProgramme(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Academic Level</label>
            <select
              value={level}
              onChange={(e) => setLevel(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-700"
            >
              <option value="100 Level">100 Level</option>
              <option value="200 Level">200 Level</option>
              <option value="300 Level">300 Level</option>
              <option value="400 Level">400 Level</option>
              <option value="500 Level">500 Level</option>
              <option value="Graduated / Alumni">Graduated / Alumni</option>
            </select>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Phone &amp; Entry Year</label>
            <div className="grid grid-cols-3 gap-2">
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+234..."
                className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
              />
              <input
                type="text"
                value={entryYear}
                onChange={(e) => setEntryYear(e.target.value)}
                placeholder="2023"
                className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
              />
            </div>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-200 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-[#0F2544] hover:bg-[#16345E] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60"
          >
            {saving ? 'Saving Profile...' : 'Save Student Profile'}
          </button>
        </div>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// New Clearance Application Page
// ---------------------------------------------------------------------------
function NewClearanceView({
  student,
  meta,
  onSubmitted,
  onGoProfile,
}: {
  student: StudentRecord | null;
  meta: AppMeta | null;
  onSubmitted: (req: ClearanceRequest) => void;
  onGoProfile: () => void;
}) {
  const [sessions, setSessions] = useState<ClearanceSession[]>([]);
  const [requirements, setRequirements] = useState<ClearanceRequirement[]>([]);
  const [sessionId, setSessionId] = useState('');
  const [clearanceType, setClearanceType] = useState(
    meta?.clearance_types?.[0] || 'Graduation Clearance'
  );
  const [justification, setJustification] = useState('');
  const [studentNotes, setStudentNotes] = useState('');
  const [declaration, setDeclaration] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<{ sessions: ClearanceSession[] }>('/api/sessions/active')
      .then((res) => {
        setSessions(res.sessions);
        if (res.sessions[0]) {
          setSessionId(String(res.sessions[0].session_id));
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    apiFetch<{ requirements: ClearanceRequirement[] }>(
      `/api/student/requirements?clearance_type=${encodeURIComponent(clearanceType)}`
    )
      .then((res) => setRequirements(res.requirements))
      .catch(() => {});
  }, [clearanceType]);

  const profileComplete = Boolean(
    student?.matric_number &&
      student?.department_id &&
      student?.faculty &&
      student?.programme &&
      student?.level
  );

  async function submitConfirmed() {
    setConfirmOpen(false);
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch<{ request: ClearanceRequest }>('/api/student/clearance-requests', {
        method: 'POST',
        body: JSON.stringify({
          session_id: Number(sessionId),
          clearance_type: clearanceType,
          justification: justification.trim(),
          student_notes: studentNotes.trim(),
          declaration_accepted: declaration,
        }),
      });
      onSubmitted(res.request);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to submit clearance application.');
    } finally {
      setSubmitting(false);
    }
  }

  function handlePreSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!profileComplete) {
      setError('Please complete your student profile before submitting.');
      return;
    }
    if (justification.trim().length < 10) {
      setError('Please enter a justification of at least 10 characters.');
      return;
    }
    if (!declaration) {
      setError('Please confirm the student clearance declaration.');
      return;
    }
    setConfirmOpen(true);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900">
          New Clearance Application
        </h1>
        <p className="text-sm text-slate-600 mt-1">
          Review applicable departmental requirements and submit your clearance request for routing.
        </p>
      </div>

      {!profileComplete && (
        <div className="p-4 rounded-md bg-amber-50 border border-amber-200 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 text-sm text-amber-900">
            <AlertTriangle className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>Your student profile is missing required academic details.</span>
          </div>
          <button
            type="button"
            onClick={onGoProfile}
            className="px-3.5 py-1.5 text-xs font-semibold bg-amber-800 text-white rounded-md whitespace-nowrap"
          >
            Complete Profile
          </button>
        </div>
      )}

      {error && (
        <div role="alert" className="p-4 rounded-md bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Application Form */}
        <form
          onSubmit={handlePreSubmit}
          className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6 space-y-5"
        >
          <div className="pb-4 border-b border-slate-200">
            <h2 className="font-display text-base font-bold text-slate-900">
              Applicant Verification
            </h2>
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
              <div>
                <dt className="text-slate-500">Matriculation No.</dt>
                <dd className="font-mono font-semibold text-slate-900 mt-0.5">
                  {student?.matric_number || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Department</dt>
                <dd className="font-medium text-slate-900 mt-0.5">
                  {student?.department_name || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500">Programme</dt>
                <dd className="font-medium text-slate-900 mt-0.5">{student?.programme || '—'}</dd>
              </div>
              <div>
                <dt className="text-slate-500">Level</dt>
                <dd className="font-medium text-slate-900 mt-0.5">{student?.level || '—'}</dd>
              </div>
            </dl>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Academic Session <span className="text-red-600">*</span>
              </label>
              <select
                required
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-700"
              >
                {sessions.map((s) => (
                  <option key={s.session_id} value={s.session_id}>
                    {s.session_name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Clearance Type <span className="text-red-600">*</span>
              </label>
              <select
                required
                value={clearanceType}
                onChange={(e) => setClearanceType(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-700"
              >
                {(meta?.clearance_types || ['Graduation Clearance']).map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Purpose / Justification <span className="text-red-600">*</span>
            </label>
            <textarea
              rows={3}
              required
              value={justification}
              onChange={(e) => setJustification(e.target.value)}
              placeholder="State your academic completion or clearance purpose (e.g., Completed 400L examinations and final-year project submission)."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Additional Notes for Reviewing Officers (Optional)
            </label>
            <textarea
              rows={2}
              value={studentNotes}
              onChange={(e) => setStudentNotes(e.target.value)}
              placeholder="Include receipt references, supervisor name, or hostel details if applicable."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
            />
          </div>

          <label className="flex items-start gap-2.5 text-sm text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={declaration}
              onChange={(e) => setDeclaration(e.target.checked)}
              className="mt-1 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
            />
            <span>
              I confirm that all academic and financial information provided is accurate and that I
              have settled or am ready to verify obligations with each required university unit.
            </span>
          </label>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={submitting || !profileComplete}
              className="px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60"
            >
              {submitting ? 'Submitting Application...' : 'Submit Clearance Application'}
            </button>
          </div>
        </form>

        {/* Applicable Requirements Checklist */}
        <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-lg p-6">
          <h2 className="font-display text-base font-bold text-slate-900">
            Applicable Clearance Requirements
          </h2>
          <p className="text-xs text-slate-500 mt-1 mb-4">
            Your application will be routed to the units below. Supporting documents can be uploaded
            immediately after submission.
          </p>

          <div className="divide-y divide-slate-100">
            {requirements.length === 0 ? (
              <p className="text-sm text-slate-500 py-4">No active requirements configured.</p>
            ) : (
              requirements.map((req) => (
                <div key={req.requirement_id} className="py-3.5 first:pt-0 last:pb-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#0F2544]">
                      {req.department_name}
                    </span>
                    <span className="text-xs text-slate-500">
                      {req.requires_document ? 'Document required' : 'Verification check'}
                    </span>
                  </div>
                  <p className="text-sm font-medium text-slate-900 mt-1">{req.title}</p>
                  <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">{req.description}</p>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>

      <ConfirmModal
        open={confirmOpen}
        title="Confirm Clearance Submission"
        message={`Submit ${clearanceType} for the selected academic session? This will create approval tasks across your academic department and all mandatory clearance units.`}
        confirmLabel="Submit Application"
        onConfirm={submitConfirmed}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Clearance Progress, Document Uploads, Resubmission & Printable Certificate
// ---------------------------------------------------------------------------
function ClearanceProgressView({
  requestId,
  requests,
  meta,
  onSelectRequest,
  onRefreshAll,
  onNavigateApply,
}: {
  requestId: number | null;
  requests: ClearanceRequest[];
  meta: AppMeta | null;
  onSelectRequest: (id: number) => void;
  onRefreshAll: () => void;
  onNavigateApply: () => void;
}) {
  const [detail, setDetail] = useState<ClearanceRequest | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  // Upload state
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadLabel, setUploadLabel] = useState('');
  const [uploadDeptId, setUploadDeptId] = useState('');
  const [uploading, setUploading] = useState(false);

  // Resubmission state
  const [resubmitJustif, setResubmitJustif] = useState('');
  const [resubmitNotes, setResubmitNotes] = useState('');
  const [resubmitting, setResubmitting] = useState(false);

  // Printable certificate modal/view state
  const [printMode, setPrintMode] = useState(false);
  const [deleteDocId, setDeleteDocId] = useState<number | null>(null);

  const loadDetail = useCallback(async (id: number) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ request: ClearanceRequest }>(
        `/api/student/clearance-requests/${id}`
      );
      setDetail(res.request);
      setResubmitJustif(res.request.justification);
      setResubmitNotes(res.request.student_notes || '');
      if (res.request.approvals[0]) {
        setUploadDeptId(String(res.request.approvals[0].department_id));
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load clearance details.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (requestId) {
      loadDetail(requestId);
    } else {
      setDetail(null);
    }
  }, [requestId, loadDetail]);

  async function handleUpload(e: FormEvent) {
    e.preventDefault();
    if (!detail || !uploadFile) return;
    setUploading(true);
    setError(null);
    setActionMsg(null);
    try {
      const formData = new FormData();
      formData.append('document', uploadFile);
      formData.append('document_label', uploadLabel.trim() || uploadFile.name);
      if (uploadDeptId) formData.append('department_id', uploadDeptId);

      await apiFetch(`/api/student/clearance-requests/${detail.request_id}/documents`, {
        method: 'POST',
        body: formData,
      });

      setUploadFile(null);
      setUploadLabel('');
      setActionMsg('Supporting document uploaded successfully.');
      await loadDetail(detail.request_id);
      onRefreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Document upload failed.');
    } finally {
      setUploading(false);
    }
  }

  async function handleResubmit(e: FormEvent) {
    e.preventDefault();
    if (!detail) return;
    setResubmitting(true);
    setError(null);
    setActionMsg(null);
    try {
      await apiFetch(`/api/student/clearance-requests/${detail.request_id}/resubmit`, {
        method: 'PUT',
        body: JSON.stringify({
          justification: resubmitJustif.trim(),
          student_notes: resubmitNotes.trim(),
        }),
      });
      setActionMsg('Corrections resubmitted. The unit(s) have been notified for re-review.');
      await loadDetail(detail.request_id);
      onRefreshAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to resubmit corrections.');
    } finally {
      setResubmitting(false);
    }
  }

  async function confirmDeleteDoc() {
    if (!deleteDocId || !detail) return;
    try {
      await apiFetch(`/api/student/documents/${deleteDocId}`, { method: 'DELETE' });
      setDeleteDocId(null);
      setActionMsg('Document deleted.');
      await loadDetail(detail.request_id);
      onRefreshAll();
    } catch (err) {
      setDeleteDocId(null);
      setError(err instanceof ApiError ? err.message : 'Unable to delete document.');
    }
  }

  if (!requestId || requests.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-lg p-10 text-center">
        <FileText className="w-10 h-10 text-slate-400 mx-auto mb-3" aria-hidden="true" />
        <h2 className="font-display text-lg font-semibold text-slate-900">
          No clearance application selected
        </h2>
        <p className="text-sm text-slate-600 mt-1 mb-5">
          Submit a clearance request to monitor departmental approvals here.
        </p>
        <button
          type="button"
          onClick={onNavigateApply}
          className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md"
        >
          New Clearance Application
        </button>
      </div>
    );
  }

  if (printMode && detail && detail.overall_status === 'approved') {
    return (
      <div className="space-y-4">
        <div className="no-print flex items-center justify-between bg-white border border-slate-200 rounded-lg px-5 py-3">
          <button
            type="button"
            onClick={() => setPrintMode(false)}
            className="px-3.5 py-1.5 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
          >
            Back to Clearance Progress
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-[#0F2544] hover:bg-[#16345E] rounded-md"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
            <span>Print / Save as PDF</span>
          </button>
        </div>

        {/* Printable Official Clearance Summary */}
        <article className="print-container bg-white border border-slate-300 rounded-lg p-8 sm:p-10 max-w-4xl mx-auto">
          <div className="border-b-2 border-[#0F2544] pb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-teal-700">
                Official University Clearance Certificate
              </p>
              <h1 className="font-display text-2xl font-bold text-[#0F2544] mt-1">
                {meta?.institution_name || 'MIVA Open University, Abuja'}
              </h1>
              <p className="text-xs text-slate-600 mt-0.5">{meta?.institution_address}</p>
            </div>
            <div className="text-left sm:text-right">
              <p className="text-xs text-slate-500">Certificate Reference</p>
              <p className="font-mono text-sm font-bold text-slate-900">{detail.reference_code}</p>
              <p className="text-xs text-emerald-700 font-semibold mt-1">
                VERIFIED FINAL APPROVAL
              </p>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 py-6 border-b border-slate-200 text-sm">
            <div>
              <span className="text-xs text-slate-500 block">Student Full Name</span>
              <span className="font-semibold text-slate-900">{detail.student_name}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Matriculation Number</span>
              <span className="font-mono font-semibold text-slate-900">{detail.matric_number}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Academic Session</span>
              <span className="font-medium text-slate-900">{detail.session_name}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Faculty / School</span>
              <span className="font-medium text-slate-900">{detail.faculty}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Department</span>
              <span className="font-medium text-slate-900">{detail.student_department_name}</span>
            </div>
            <div>
              <span className="text-xs text-slate-500 block">Programme &amp; Level</span>
              <span className="font-medium text-slate-900">
                {detail.programme} ({detail.level})
              </span>
            </div>
          </div>

          <div className="py-6">
            <h2 className="font-display text-sm font-bold text-slate-900 mb-3">
              Authorised Departmental &amp; Administrative Sign-Off Record ({detail.clearance_type})
            </h2>
            <table className="w-full text-left border border-slate-200 text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                <tr>
                  <th className="py-2.5 px-3">Unit / Department</th>
                  <th className="py-2.5 px-3">Status</th>
                  <th className="py-2.5 px-3">Cleared By</th>
                  <th className="py-2.5 px-3">Timestamp</th>
                  <th className="py-2.5 px-3">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {detail.approvals.map((app) => (
                  <tr key={app.approval_id}>
                    <td className="py-2.5 px-3 font-medium text-slate-900">{app.department_name}</td>
                    <td className="py-2.5 px-3 font-semibold text-emerald-700 uppercase">
                      {app.decision}
                    </td>
                    <td className="py-2.5 px-3 text-slate-700">{app.reviewed_by_name}</td>
                    <td className="py-2.5 px-3 font-mono text-slate-600">
                      {formatDateTime(app.reviewed_at)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-600">{app.remarks || 'Cleared'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="pt-6 border-t border-slate-200 flex flex-col sm:flex-row sm:items-end justify-between gap-6 text-xs text-slate-600">
            <div>
              <p>
                Issued electronically on{' '}
                <span className="font-mono text-slate-900">
                  {formatDateTime(detail.completed_at || new Date().toISOString())}
                </span>
              </p>
              <p className="mt-1">
                This summary confirms the student has satisfied all institutional clearance
                obligations for the specified session and clearance category.
              </p>
            </div>
            <div className="sm:text-right shrink-0">
              <div className="w-48 border-b border-slate-400 mb-1 sm:ml-auto" />
              <p className="font-semibold text-slate-900">
                {meta?.registrar_name || 'Office of the Registrar'}
              </p>
            </div>
          </div>
        </article>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Clearance Progress</h1>
          <p className="text-sm text-slate-600 mt-1">
            Track real-time departmental decisions, upload supporting documents, or address
            corrections.
          </p>
        </div>

        {requests.length > 1 && (
          <div className="flex items-center gap-2">
            <label htmlFor="req-switcher" className="text-xs font-medium text-slate-600">
              Application:
            </label>
            <select
              id="req-switcher"
              value={requestId}
              onChange={(e) => onSelectRequest(Number(e.target.value))}
              className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md bg-white"
            >
              {requests.map((r) => (
                <option key={r.request_id} value={r.request_id}>
                  {r.reference_code} ({r.session_name})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {error && (
        <div role="alert" className="p-4 rounded-md bg-red-50 border border-red-200 text-sm text-red-800">
          {error}
        </div>
      )}
      {actionMsg && (
        <div
          role="status"
          className="p-4 rounded-md bg-emerald-50 border border-emerald-200 text-sm text-emerald-800"
        >
          {actionMsg}
        </div>
      )}

      {loading || !detail ? (
        <div className="bg-white border border-slate-200 rounded-lg p-8">
          <div className="h-6 w-64 bg-slate-200 rounded animate-pulse mb-4" />
          <div className="h-32 w-full bg-slate-100 rounded animate-pulse" />
        </div>
      ) : (
        <>
          {/* Header Summary Card */}
          <section className="bg-white border border-slate-200 rounded-lg p-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-200">
              <div>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-display text-lg font-bold text-slate-900 font-mono">
                    {detail.reference_code}
                  </h2>
                  <StatusIndicator status={detail.overall_status} />
                </div>
                <p className="text-sm text-slate-600 mt-1">
                  {detail.clearance_type} <span aria-hidden="true">·</span> {detail.session_name}{' '}
                  <span aria-hidden="true">·</span> Submitted {formatDateTime(detail.submitted_at)}
                </p>
              </div>

              {detail.overall_status === 'approved' && (
                <button
                  type="button"
                  onClick={() => setPrintMode(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F2544] hover:bg-[#16345E] text-white text-sm font-semibold rounded-md transition-colors whitespace-nowrap shrink-0"
                >
                  <Printer className="w-4 h-4" aria-hidden="true" />
                  <span>View Printable Clearance Summary</span>
                </button>
              )}
            </div>

            <div className="pt-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-600 mb-2">
                <span>
                  Overall Clearance Progress ({detail.approved_count}/{detail.total_units} units
                  approved)
                </span>
                <span className="font-mono tabular-nums">{detail.progress_percent}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    detail.overall_status === 'rejected'
                      ? 'bg-red-600'
                      : detail.overall_status === 'correction_required'
                        ? 'bg-amber-600'
                        : 'bg-teal-600'
                  }`}
                  style={{ width: `${detail.progress_percent}%` }}
                />
              </div>

              <div className="mt-4 text-sm text-slate-700">
                <span className="font-semibold text-slate-900">Justification: </span>
                {detail.justification}
              </div>
              {detail.student_notes && (
                <div className="mt-1 text-sm text-slate-600">
                  <span className="font-semibold text-slate-900">Student Notes: </span>
                  {detail.student_notes}
                </div>
              )}
            </div>
          </section>

          {/* Correction Resubmission Panel */}
          {detail.overall_status === 'correction_required' && (
            <section className="bg-amber-50/60 border border-amber-200 rounded-lg p-6">
              <div className="flex items-start gap-3 mb-4">
                <RefreshCw className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-base font-bold text-slate-900">
                    Corrections Required — Resubmit Updated Information
                  </h2>
                  <p className="text-sm text-slate-700 mt-0.5">
                    One or more clearance units requested changes. Upload any corrected documents
                    below, update your notes/justification, and resubmit for re-review.
                  </p>
                </div>
              </div>

              <form onSubmit={handleResubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Updated Justification
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={resubmitJustif}
                    onChange={(e) => setResubmitJustif(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1">
                    Response / Correction Notes for Reviewer
                  </label>
                  <textarea
                    rows={2}
                    value={resubmitNotes}
                    onChange={(e) => setResubmitNotes(e.target.value)}
                    placeholder="Explain what was corrected (e.g., Uploaded clearer Bursary receipt with RRR number)."
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={resubmitting}
                    className="px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60"
                  >
                    {resubmitting ? 'Resubmitting...' : 'Resubmit Corrected Clearance'}
                  </button>
                </div>
              </form>
            </section>
          )}

          {/* Unit-by-Unit Approval Matrix */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200">
              <h2 className="font-display text-base font-bold text-slate-900">
                Departmental &amp; Unit Approvals
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-6">Unit / Office</th>
                    <th className="py-3 px-4">Decision</th>
                    <th className="py-3 px-4">Reviewer</th>
                    <th className="py-3 px-4">Timestamp</th>
                    <th className="py-3 px-6">Remarks / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {detail.approvals.map((app) => (
                    <tr key={app.approval_id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-6">
                        <div className="font-semibold text-slate-900">{app.department_name}</div>
                        <div className="text-xs text-slate-500">{app.location}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusIndicator status={app.decision} />
                      </td>
                      <td className="py-3.5 px-4 text-slate-700">
                        {app.reviewed_by_name || 'Pending assignment'}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-500">
                        {formatDateTime(app.reviewed_at)}
                      </td>
                      <td className="py-3.5 px-6 text-slate-700 max-w-md">
                        {app.remarks || <span className="text-slate-400">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Supporting Documents Section */}
          <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                Supporting Clearance Documents
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Upload PDF, JPG, or PNG evidence (max 5MB per file) such as Bursary receipts or
                project approval pages.
              </p>
            </div>

            {detail.overall_status !== 'approved' && (
              <form
                onSubmit={handleUpload}
                className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end bg-slate-50 border border-slate-200 rounded-md p-4"
              >
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Target Unit
                  </label>
                  <select
                    value={uploadDeptId}
                    onChange={(e) => setUploadDeptId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  >
                    {detail.approvals.map((a) => (
                      <option key={a.department_id} value={a.department_id}>
                        {a.department_name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-4">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Document Label
                  </label>
                  <input
                    type="text"
                    required
                    value={uploadLabel}
                    onChange={(e) => setUploadLabel(e.target.value)}
                    placeholder="e.g. Convocation Fee RRR Receipt"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                  />
                </div>

                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    File (PDF/JPG/PNG)
                  </label>
                  <input
                    type="file"
                    required
                    accept=".pdf,.jpg,.jpeg,.png"
                    onChange={(e) => setUploadFile(e.target.files?.[0] ?? null)}
                    className="w-full text-xs text-slate-600 file:mr-2 file:py-1.5 file:px-3 file:rounded-md file:border-0 file:text-xs file:font-medium file:bg-[#0F2544] file:text-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <button
                    type="submit"
                    disabled={uploading || !uploadFile}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md disabled:opacity-60"
                  >
                    <Upload className="w-4 h-4" aria-hidden="true" />
                    <span>{uploading ? 'Uploading...' : 'Upload'}</span>
                  </button>
                </div>
              </form>
            )}

            <div className="divide-y divide-slate-100">
              {!detail.documents || detail.documents.length === 0 ? (
                <p className="text-sm text-slate-500 py-2">
                  No supporting documents have been attached to this request yet.
                </p>
              ) : (
                detail.documents.map((doc) => (
                  <div
                    key={doc.document_id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-900">{doc.document_label}</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {doc.original_name} <span aria-hidden="true">·</span>{' '}
                        <span className="font-mono">{formatBytes(doc.file_size)}</span>{' '}
                        {doc.department_name && (
                          <>
                            <span aria-hidden="true">·</span> {doc.department_name}
                          </>
                        )}{' '}
                        <span aria-hidden="true">·</span> {formatDateTime(doc.created_at)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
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
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Download</span>
                      </button>

                      {detail.overall_status !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => setDeleteDocId(doc.document_id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-md hover:bg-red-50"
                          aria-label={`Remove ${doc.document_label}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </>
      )}

      <ConfirmModal
        open={deleteDocId !== null}
        title="Remove Supporting Document"
        message="Are you sure you want to delete this uploaded document from your clearance request?"
        confirmLabel="Remove Document"
        variant="danger"
        onConfirm={confirmDeleteDoc}
        onCancel={() => setDeleteDocId(null)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Clearance History Page
// ---------------------------------------------------------------------------
function ClearanceHistoryView({
  requests,
  loading,
  error,
  onOpenRequest,
  onNewApplication,
}: {
  requests: ClearanceRequest[];
  loading: boolean;
  error: string | null;
  onOpenRequest: (id: number) => void;
  onNewApplication: () => void;
}) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  const filtered = requests.filter((r) => {
    const matchesStatus = statusFilter === 'all' || r.overall_status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchesQuery =
      !q ||
      r.reference_code.toLowerCase().includes(q) ||
      r.clearance_type.toLowerCase().includes(q) ||
      r.session_name.toLowerCase().includes(q);
    return matchesStatus && matchesQuery;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Clearance History</h1>
          <p className="text-sm text-slate-600 mt-1">
            All clearance applications submitted across academic sessions.
          </p>
        </div>
        <button
          type="button"
          onClick={onNewApplication}
          className="px-4 py-2 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md whitespace-nowrap"
        >
          New Application
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search
            className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by reference code, type, or session..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
        >
          <option value="all">All Statuses</option>
          <option value="pending">Pending</option>
          <option value="in_progress">In Progress</option>
          <option value="correction_required">Correction Required</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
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
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No clearance requests match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-5">Reference Code</th>
                  <th className="py-3 px-4">Session</th>
                  <th className="py-3 px-4">Clearance Type</th>
                  <th className="py-3 px-4">Progress</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Submitted</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((req) => (
                  <tr key={req.request_id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-5 font-mono font-semibold text-slate-900">
                      {req.reference_code}
                    </td>
                    <td className="py-3.5 px-4 text-slate-700">{req.session_name}</td>
                    <td className="py-3.5 px-4 text-slate-700">{req.clearance_type}</td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-600 tabular-nums">
                      {req.approved_count}/{req.total_units} ({req.progress_percent}%)
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusIndicator status={req.overall_status} />
                    </td>
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-500">
                      {formatDateTime(req.submitted_at)}
                    </td>
                    <td className="py-3.5 px-5 text-right">
                      <button
                        type="button"
                        onClick={() => onOpenRequest(req.request_id)}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline"
                      >
                        {req.overall_status === 'approved' ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>View &amp; Print</span>
                          </>
                        ) : (
                          <span>Open Details</span>
                        )}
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

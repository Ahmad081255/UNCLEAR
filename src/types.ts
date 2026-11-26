export type RoleName = 'admin' | 'department_head' | 'departmental_staff' | 'student';

export type ClearanceStatus =
  | 'pending'
  | 'in_progress'
  | 'correction_required'
  | 'approved'
  | 'rejected';

export type ApprovalDecision = 'pending' | 'approved' | 'rejected' | 'correction_required';

export interface UserProfile {
  user_id: number;
  role_id: number;
  role_name: RoleName;
  role_display_name: string;
  department_id: number | null;
  department_name: string | null;
  department_code: string | null;
  unit_type: 'academic' | 'administrative' | null;
  department_location?: string | null;
  full_name: string;
  email: string;
  account_status: 'active' | 'inactive';
  last_login_at?: string | null;
  created_at?: string;
}

export interface StudentRecord {
  student_id: number;
  user_id: number;
  department_id: number;
  department_name: string;
  department_code: string;
  matric_number: string;
  faculty: string;
  programme: string;
  level: string;
  phone?: string | null;
  entry_year?: string | null;
}

export interface Department {
  department_id: number;
  department_name: string;
  department_code: string;
  unit_type: 'academic' | 'administrative';
  faculty?: string | null;
  is_clearance_unit: number;
  is_active: number;
  location: string;
  description?: string | null;
  staff_or_student_count?: number;
}

export interface ClearanceSession {
  session_id: number;
  session_name: string;
  is_active: number;
  starts_at?: string | null;
  ends_at?: string | null;
}

export interface ClearanceRequirement {
  requirement_id: number;
  department_id: number;
  department_name?: string;
  department_code?: string;
  unit_type?: string;
  location?: string;
  title: string;
  description: string;
  clearance_type: string;
  requires_document: number;
  is_mandatory: number;
  is_active: number;
}

export interface ClearanceApproval {
  approval_id: number;
  request_id: number;
  department_id: number;
  reviewed_by: number | null;
  reviewed_by_name?: string | null;
  decision: ApprovalDecision;
  remarks: string | null;
  reviewed_at: string | null;
  created_at: string;
  department_name: string;
  department_code: string;
  unit_type: string;
  location: string;
}

export interface ClearanceDocument {
  document_id: number;
  request_id: number;
  department_id: number | null;
  department_name?: string | null;
  requirement_id: number | null;
  document_label: string;
  original_name: string;
  mime_type: string;
  file_size: number;
  created_at: string;
}

export interface ClearanceRequest {
  request_id: number;
  reference_code: string;
  student_id: number;
  session_id: number;
  session_name: string;
  clearance_type: string;
  justification: string;
  student_notes?: string | null;
  overall_status: ClearanceStatus;
  submitted_at: string;
  completed_at?: string | null;
  student_name?: string;
  student_email?: string;
  matric_number?: string;
  faculty?: string;
  programme?: string;
  level?: string;
  phone?: string;
  student_department_id?: number;
  student_department_name?: string;
  student_department?: string;
  approvals: ClearanceApproval[];
  documents?: ClearanceDocument[];
  total_units: number;
  approved_count: number;
  rejected_count: number;
  correction_count: number;
  pending_count: number;
  progress_percent: number;
}

export interface StaffAssignedTask {
  approval_id: number;
  request_id: number;
  department_id: number;
  decision: ApprovalDecision;
  remarks: string | null;
  reviewed_at: string | null;
  reference_code: string;
  clearance_type: string;
  justification?: string;
  overall_status: ClearanceStatus;
  submitted_at: string;
  session_id: number;
  session_name: string;
  student_id: number;
  matric_number: string;
  programme: string;
  level: string;
  faculty: string;
  student_name: string;
  student_email: string;
  student_department: string;
  reviewed_by_name?: string | null;
}

export interface NotificationItem {
  notification_id: number;
  user_id: number;
  request_id: number | null;
  title: string;
  message: string;
  type: 'info' | 'success' | 'warning' | 'error';
  is_read: number;
  read_at: string | null;
  created_at: string;
}

export interface AuditLogItem {
  audit_id: number;
  actor_user_id: number | null;
  actor_name: string;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: number | null;
  details: string;
  created_at: string;
}

export interface AppMeta {
  institution_name: string;
  institution_short: string;
  institution_address: string;
  registrar_name: string;
  clearance_portal_title: string;
  database_driver?: 'sqlite' | 'tidb';
  database_label?: string;
  email_configured?: boolean;
  email_transport?: string;
  runtime_mode: string;
  production_target: string;
  demo_mode: boolean;
  faculties: string[];
  clearance_types: string[];
  academic_departments: Department[];
}

export type PageId =
  | 'student-dashboard'
  | 'student-profile'
  | 'student-apply'
  | 'student-progress'
  | 'student-history'
  | 'staff-dashboard'
  | 'staff-requests'
  | 'staff-review'
  | 'admin-dashboard'
  | 'admin-users'
  | 'admin-departments'
  | 'admin-requirements'
  | 'admin-reports'
  | 'admin-tests'
  | 'notifications'
  | 'account-settings';

export type TestSuiteType = 'unit' | 'integration' | 'performance';

export interface TestCaseResult {
  id: string;
  suite: TestSuiteType;
  name: string;
  category: string;
  status: 'passed' | 'failed';
  durationMs: number;
  assertions: number;
  detail: string;
  error?: string;
}

export interface BenchmarkMetricRow {
  scenario: string;
  requests: number;
  concurrency: number;
  successRate: string;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  throughputRps: number;
}

export interface SuiteExecutionReport {
  suite: TestSuiteType;
  title: string;
  runtime: string;
  executedAt: string;
  total: number;
  passed: number;
  failed: number;
  durationMs: number;
  cases: TestCaseResult[];
  benchmarks?: BenchmarkMetricRow[];
}

export interface TestRunApiResponse {
  requested_suite: string;
  summary: {
    total_tests: number;
    passed: number;
    failed: number;
    total_duration_ms: number;
    executed_at: string;
  };
  reports: SuiteExecutionReport[];
}


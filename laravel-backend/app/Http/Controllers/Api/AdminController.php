<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Mail\ClearanceStatusMail;
use App\Models\AuditLog;
use App\Models\ClearanceApproval;
use App\Models\ClearanceRequest;
use App\Models\ClearanceRequirement;
use App\Models\ClearanceSession;
use App\Models\Department;
use App\Models\Notification;
use App\Models\Role;
use App\Models\Student;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Symfony\Component\HttpFoundation\StreamedResponse;

class AdminController extends Controller
{
    public function dashboard(): JsonResponse
    {
        return response()->json([
            'user_counts' => [
                'total_users' => User::count(),
                'active_users' => User::where('account_status', 'active')->count(),
                'total_students' => User::whereHas('role', fn ($q) => $q->where('role_name', 'student'))->count(),
                'total_staff' => User::whereHas('role', fn ($q) => $q->whereIn('role_name', ['departmental_staff', 'department_head']))->count(),
            ],
            'request_counts' => [
                'total_requests' => ClearanceRequest::count(),
                'pending' => ClearanceRequest::where('overall_status', 'pending')->count(),
                'in_progress' => ClearanceRequest::where('overall_status', 'in_progress')->count(),
                'correction_required' => ClearanceRequest::where('overall_status', 'correction_required')->count(),
                'approved' => ClearanceRequest::where('overall_status', 'approved')->count(),
                'rejected' => ClearanceRequest::where('overall_status', 'rejected')->count(),
            ],
            'unit_breakdown' => Department::where('is_active', true)
                ->withCount([
                    'approvals as pending_tasks' => fn ($q) => $q->where('decision', 'pending'),
                    'approvals as approved_tasks' => fn ($q) => $q->where('decision', 'approved'),
                    'approvals as rejected_tasks' => fn ($q) => $q->where('decision', 'rejected'),
                    'approvals as correction_tasks' => fn ($q) => $q->where('decision', 'correction_required'),
                ])
                ->get(),
            'recent_audit_logs' => AuditLog::orderByDesc('created_at')->limit(12)->get(),
        ]);
    }

    public function roles(): JsonResponse
    {
        return response()->json(['roles' => Role::all()]);
    }

    public function users(Request $request): JsonResponse
    {
        $q = trim((string) $request->query('q', ''));
        $role = (string) $request->query('role', 'all');
        $status = (string) $request->query('status', 'all');

        $users = User::with(['role', 'department', 'student'])
            ->when($role !== 'all', fn ($query) => $query->whereHas('role', fn ($r) => $r->where('role_name', $role)))
            ->when($status !== 'all', fn ($query) => $query->where('account_status', $status))
            ->when($q !== '', function ($query) use ($q) {
                $query->where('full_name', 'like', "%{$q}%")
                    ->orWhere('email', 'like', "%{$q}%")
                    ->orWhereHas('student', fn ($s) => $s->where('matric_number', 'like', "%{$q}%"));
            })
            ->orderByDesc('created_at')
            ->get();

        return response()->json(['users' => $users]);
    }

    public function storeUser(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'full_name' => ['required', 'string', 'min:3', 'max:100'],
            'email' => ['required', 'email', 'max:150', 'unique:users,email'],
            'password' => ['required', 'string', 'min:8'],
            'role_id' => ['required', 'integer', 'exists:roles,role_id'],
            'department_id' => ['nullable', 'integer', 'exists:departments,department_id'],
            'account_status' => ['nullable', 'in:active,inactive'],
            'matric_number' => ['nullable', 'string', 'unique:students,matric_number'],
            'faculty' => ['nullable', 'string'],
            'programme' => ['nullable', 'string'],
            'level' => ['nullable', 'string'],
        ]);

        $role = Role::findOrFail($validated['role_id']);

        $user = DB::transaction(function () use ($validated, $role, $request) {
            $user = User::create([
                'role_id' => $role->role_id,
                'department_id' => $validated['department_id'] ?? null,
                'full_name' => trim($validated['full_name']),
                'email' => strtolower(trim($validated['email'])),
                'password_hash' => Hash::make($validated['password']),
                'account_status' => $validated['account_status'] ?? 'active',
            ]);

            if ($role->role_name === 'student') {
                Student::create([
                    'user_id' => $user->user_id,
                    'department_id' => $validated['department_id'],
                    'matric_number' => strtoupper(trim($validated['matric_number'])),
                    'faculty' => $validated['faculty'],
                    'programme' => $validated['programme'],
                    'level' => $validated['level'],
                ]);
            }

            Notification::create([
                'user_id' => $user->user_id,
                'title' => 'Security Reminder: Change Your Password',
                'message' => 'Your account was created by a system administrator with a temporary password. Please open Account Settings and change your password immediately.',
                'type' => 'warning',
            ]);

            AuditLog::create([
                'actor_user_id' => $request->user()->user_id,
                'actor_name' => $request->user()->full_name,
                'actor_role' => $request->user()->role->role_name,
                'action' => 'ADMIN_USER_CREATED',
                'target_type' => 'user',
                'target_id' => $user->user_id,
                'details' => "Created user {$user->email} with role {$role->role_name}.",
            ]);

            $plainPassword = (string) $validated['password'];
            DB::afterCommit(function () use ($user, $role, $plainPassword) {
                if (config('mail.mailers.smtp.username') && $user->email) {
                    Mail::to($user->email)->queue(new ClearanceStatusMail(
                        recipientName: $user->full_name,
                        subjectLine: 'Your UniClear Account Credentials',
                        headingText: 'Your Portal Account Has Been Created',
                        bodyMessage: 'A system administrator has created your UniClear Clearance Portal account. Sign in with the credentials below, and change your password immediately under Account Settings once signed in.',
                        statusLabel: 'Action Required: Change Password',
                        details: [
                            'Login Email' => $user->email,
                            'Temporary Password' => $plainPassword,
                            'Assigned Role' => $role->display_name,
                            'Security Notice' => 'Sign in and change your password immediately in Account Settings.',
                        ],
                    ));
                }
            });

            return $user;
        });

        return response()->json(['message' => 'User account created.', 'user_id' => $user->user_id], 201);
    }

    public function updateUserStatus(Request $request, int $id): JsonResponse
    {
        $validated = $request->validate([
            'account_status' => ['required', 'in:active,inactive'],
        ]);

        if ((int) $request->user()->user_id === $id && $validated['account_status'] === 'inactive') {
            return response()->json(['message' => 'Cannot deactivate your own administrator account.'], 422);
        }

        $target = User::findOrFail($id);
        $target->update(['account_status' => $validated['account_status']]);

        if ($validated['account_status'] === 'inactive') {
            $target->tokens()->delete();
        }

        AuditLog::create([
            'actor_user_id' => $request->user()->user_id,
            'actor_name' => $request->user()->full_name,
            'actor_role' => $request->user()->role->role_name,
            'action' => $validated['account_status'] === 'active' ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
            'target_type' => 'user',
            'target_id' => $target->user_id,
            'details' => "Set {$target->email} status to {$validated['account_status']}.",
        ]);

        return response()->json(['message' => 'Account status updated.']);
    }

    public function departments(): JsonResponse
    {
        return response()->json(['departments' => Department::orderBy('unit_type')->orderBy('department_name')->get()]);
    }

    public function storeDepartment(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'department_name' => ['required', 'string', 'max:120', 'unique:departments,department_name'],
            'department_code' => ['required', 'string', 'max:20', 'unique:departments,department_code'],
            'unit_type' => ['required', 'in:academic,administrative'],
            'faculty' => ['nullable', 'string', 'max:150'],
            'is_clearance_unit' => ['boolean'],
            'location' => ['required', 'string', 'max:150'],
            'description' => ['nullable', 'string'],
        ]);

        $dept = Department::create($validated);
        return response()->json(['message' => 'Department created.', 'department' => $dept], 201);
    }

    public function requirements(): JsonResponse
    {
        return response()->json([
            'requirements' => ClearanceRequirement::with('department')->orderBy('department_id')->get(),
        ]);
    }

    public function storeRequirement(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'department_id' => ['required', 'integer', 'exists:departments,department_id'],
            'title' => ['required', 'string', 'max:150'],
            'description' => ['required', 'string'],
            'clearance_type' => ['required', 'string', 'max:100'],
            'requires_document' => ['boolean'],
            'is_mandatory' => ['boolean'],
        ]);

        $req = ClearanceRequirement::create($validated);
        return response()->json(['message' => 'Requirement created.', 'requirement' => $req], 201);
    }

    public function requests(Request $request): JsonResponse
    {
        $status = (string) $request->query('status', 'all');
        $q = trim((string) $request->query('q', ''));

        $requests = ClearanceRequest::with(['session', 'student.user', 'student.department', 'approvals.department', 'approvals.reviewer'])
            ->when($status !== 'all', fn ($query) => $query->where('overall_status', $status))
            ->when($q !== '', function ($query) use ($q) {
                $query->where('reference_code', 'like', "%{$q}%")
                    ->orWhereHas('student', function ($s) use ($q) {
                        $s->where('matric_number', 'like', "%{$q}%")
                            ->orWhereHas('user', fn ($u) => $u->where('full_name', 'like', "%{$q}%"));
                    });
            })
            ->orderByDesc('submitted_at')
            ->get();

        return response()->json(['requests' => $requests]);
    }

    public function auditLogs(Request $request): JsonResponse
    {
        $q = trim((string) $request->query('q', ''));
        $logs = AuditLog::when($q !== '', function ($query) use ($q) {
            $query->where('actor_name', 'like', "%{$q}%")
                ->orWhere('action', 'like', "%{$q}%")
                ->orWhere('details', 'like', "%{$q}%");
        })
            ->orderByDesc('created_at')
            ->limit(200)
            ->get();

        return response()->json(['logs' => $logs]);
    }

    public function exportCsv(): StreamedResponse
    {
        $rows = ClearanceRequest::with(['student.user', 'student.department', 'session'])
            ->orderByDesc('submitted_at')
            ->get();

        return response()->streamDownload(function () use ($rows) {
            $out = fopen('php://output', 'w');
            fputcsv($out, [
                'Reference Code',
                'Student Name',
                'Matric Number',
                'Faculty',
                'Department',
                'Programme',
                'Level',
                'Session',
                'Clearance Type',
                'Overall Status',
                'Submitted At',
                'Completed At',
            ]);

            foreach ($rows as $r) {
                fputcsv($out, [
                    $r->reference_code,
                    $r->student->user->full_name,
                    $r->student->matric_number,
                    $r->student->faculty,
                    $r->student->department->department_name,
                    $r->student->programme,
                    $r->student->level,
                    $r->session->session_name,
                    $r->clearance_type,
                    $r->overall_status,
                    $r->submitted_at,
                    $r->completed_at,
                ]);
            }
            fclose($out);
        }, 'clearance_report.csv', ['Content-Type' => 'text/csv; charset=UTF-8']);
    }
}

<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AuditLog;
use App\Models\Department;
use App\Models\Notification;
use App\Models\Role;
use App\Models\Student;
use App\Models\User;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

class AuthController extends Controller
{
    public function register(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'full_name' => ['required', 'string', 'min:3', 'max:100'],
            'email' => ['required', 'email', 'max:150', 'unique:users,email'],
            'password' => ['required', 'string', 'min:8', 'confirmed'],
            'matric_number' => ['required', 'string', 'min:5', 'max:50', 'unique:students,matric_number'],
            'department_id' => ['required', 'integer', 'exists:departments,department_id'],
            'faculty' => ['required', 'string', 'max:150'],
            'programme' => ['required', 'string', 'max:120'],
            'level' => ['required', 'string', 'max:30'],
            'phone' => ['nullable', 'string', 'max:30'],
            'entry_year' => ['nullable', 'string', 'max:10'],
        ]);

        $dept = Department::where('department_id', $validated['department_id'])
            ->where('unit_type', 'academic')
            ->where('is_active', true)
            ->first();

        if (! $dept) {
            return response()->json(['message' => 'Selected academic department is invalid.'], 422);
        }

        $studentRole = Role::where('role_name', 'student')->firstOrFail();

        $user = DB::transaction(function () use ($validated, $studentRole) {
            $user = User::create([
                'role_id' => $studentRole->role_id,
                'department_id' => $validated['department_id'],
                'full_name' => trim($validated['full_name']),
                'email' => strtolower(trim($validated['email'])),
                'password_hash' => Hash::make($validated['password']),
                'account_status' => 'active',
                'last_login_at' => now(),
            ]);

            $student = Student::create([
                'user_id' => $user->user_id,
                'department_id' => $validated['department_id'],
                'matric_number' => strtoupper(trim($validated['matric_number'])),
                'faculty' => trim($validated['faculty']),
                'programme' => trim($validated['programme']),
                'level' => trim($validated['level']),
                'phone' => $validated['phone'] ?? null,
                'entry_year' => $validated['entry_year'] ?? null,
            ]);

            AuditLog::create([
                'actor_user_id' => $user->user_id,
                'actor_name' => $user->full_name,
                'actor_role' => 'student',
                'action' => 'STUDENT_REGISTERED',
                'target_type' => 'student',
                'target_id' => $student->student_id,
                'details' => "Registered student {$student->matric_number}.",
            ]);

            Notification::create([
                'user_id' => $user->user_id,
                'title' => 'Welcome to the Clearance Portal',
                'message' => 'Your student account is active. Verify your profile before submitting clearance.',
                'type' => 'info',
            ]);

            return $user;
        });

        $token = $user->createToken('spa-token')->plainTextToken;
        return response()->json([
            'message' => 'Student registration successful.',
            'token' => $token,
            'user' => $user->load(['role', 'department']),
            'student' => $user->student()->with('department')->first(),
            'unread_notifications' => 1,
        ], 201);
    }

    public function login(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        $user = User::with(['role', 'department'])
            ->where('email', strtolower(trim($validated['email'])))
            ->first();

        if (! $user || ! Hash::check($validated['password'], $user->password_hash)) {
            return response()->json(['message' => 'Invalid email address or password.'], 401);
        }

        if ($user->account_status !== 'active') {
            return response()->json(['message' => 'Your account has been deactivated.'], 403);
        }

        $user->update(['last_login_at' => now()]);
        $token = $user->createToken('spa-token')->plainTextToken;

        AuditLog::create([
            'actor_user_id' => $user->user_id,
            'actor_name' => $user->full_name,
            'actor_role' => $user->role->role_name,
            'action' => 'USER_LOGIN',
            'target_type' => 'user',
            'target_id' => $user->user_id,
            'details' => "{$user->email} signed in.",
        ]);

        return response()->json([
            'message' => 'Login successful.',
            'token' => $token,
            'user' => $user,
            'student' => $user->student()->with('department')->first(),
            'unread_notifications' => $user->notifications()->where('is_read', false)->count(),
        ]);
    }

    public function logout(Request $request): JsonResponse
    {
        $user = $request->user();
        $user?->currentAccessToken()?->delete();

        if ($user) {
            AuditLog::create([
                'actor_user_id' => $user->user_id,
                'actor_name' => $user->full_name,
                'actor_role' => $user->role->role_name,
                'action' => 'USER_LOGOUT',
                'target_type' => 'user',
                'target_id' => $user->user_id,
                'details' => "{$user->email} signed out.",
            ]);
        }

        return response()->json(['message' => 'Logged out successfully.']);
    }

    public function me(Request $request): JsonResponse
    {
        $user = $request->user()->load(['role', 'department']);
        return response()->json([
            'user' => $user,
            'student' => $user->student()->with('department')->first(),
            'unread_notifications' => $user->notifications()->where('is_read', false)->count(),
        ]);
    }
}

<?php

use App\Http\Controllers\Api\AdminController;
use App\Http\Controllers\Api\AuthController;
use App\Http\Controllers\Api\DocumentController;
use App\Http\Controllers\Api\NotificationController;
use App\Http\Controllers\Api\StaffController;
use App\Http\Controllers\Api\StudentController;
use App\Http\Middleware\EnsureRole;
use App\Http\Middleware\EnsureUserIsActive;
use App\Models\ClearanceSession;
use App\Models\Department;
use Illuminate\Support\Facades\Route;

Route::get('/meta', function () {
    return response()->json([
        'institution_name' => config('clearance.institution_name'),
        'institution_short' => config('clearance.institution_short'),
        'institution_address' => config('clearance.institution_address'),
        'registrar_name' => config('clearance.registrar_name'),
        'runtime_mode' => 'laravel_mysql',
        'demo_mode' => app()->environment('local', 'testing'),
        'faculties' => config('clearance.faculties'),
        'clearance_types' => config('clearance.clearance_types'),
        'academic_departments' => Department::where('is_active', true)
            ->where('unit_type', 'academic')
            ->orderBy('department_name')
            ->get(),
    ]);
});

Route::post('/auth/register', [AuthController::class, 'register']);
Route::post('/auth/login', [AuthController::class, 'login']);

Route::middleware(['auth:sanctum', EnsureUserIsActive::class])->group(function () {
    Route::post('/auth/logout', [AuthController::class, 'logout']);
    Route::get('/auth/me', [AuthController::class, 'me']);

    Route::get('/sessions/active', fn () => response()->json([
        'sessions' => ClearanceSession::where('is_active', true)->orderByDesc('session_id')->get(),
    ]));

    Route::get('/notifications', [NotificationController::class, 'index']);
    Route::patch('/notifications/{id}/read', [NotificationController::class, 'markRead']);
    Route::post('/notifications/read-all', [NotificationController::class, 'markAllRead']);

    Route::get('/documents/{docId}/download', [DocumentController::class, 'download']);

    Route::middleware(EnsureRole::class . ':student')->prefix('student')->group(function () {
        Route::put('/profile', [StudentController::class, 'updateProfile']);
        Route::get('/requirements', [StudentController::class, 'requirements']);
        Route::get('/clearance-requests', [StudentController::class, 'index']);
        Route::post('/clearance-requests', [StudentController::class, 'store']);
        Route::get('/clearance-requests/{id}', [StudentController::class, 'show']);
        Route::put('/clearance-requests/{id}/resubmit', [StudentController::class, 'resubmit']);
        Route::post('/clearance-requests/{id}/documents', [StudentController::class, 'uploadDocument']);
        Route::delete('/documents/{docId}', [StudentController::class, 'deleteDocument']);
        Route::get('/clearance-requests/{id}/summary', [StudentController::class, 'summary']);
    });

    Route::middleware(EnsureRole::class . ':departmental_staff,department_head')->prefix('staff')->group(function () {
        Route::get('/dashboard', [StaffController::class, 'dashboard']);
        Route::get('/requests', [StaffController::class, 'index']);
        Route::get('/requests/{approvalId}', [StaffController::class, 'show']);
        Route::post('/requests/{approvalId}/review', [StaffController::class, 'review']);
    });

    Route::middleware(EnsureRole::class . ':admin')->prefix('admin')->group(function () {
        Route::get('/dashboard', [AdminController::class, 'dashboard']);
        Route::get('/roles', [AdminController::class, 'roles']);
        Route::get('/users', [AdminController::class, 'users']);
        Route::post('/users', [AdminController::class, 'storeUser']);
        Route::patch('/users/{id}/status', [AdminController::class, 'updateUserStatus']);
        Route::get('/departments', [AdminController::class, 'departments']);
        Route::post('/departments', [AdminController::class, 'storeDepartment']);
        Route::get('/requirements', [AdminController::class, 'requirements']);
        Route::post('/requirements', [AdminController::class, 'storeRequirement']);
        Route::get('/requests', [AdminController::class, 'requests']);
        Route::get('/audit-logs', [AdminController::class, 'auditLogs']);
        Route::get('/reports/export', [AdminController::class, 'exportCsv']);
    });
});

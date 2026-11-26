<?php

namespace Tests\Feature;

use App\Models\ClearanceApproval;
use App\Models\ClearanceSession;
use App\Models\Department;
use App\Models\Role;
use App\Models\User;
use Database\Seeders\DatabaseSeeder;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class ClearanceWorkflowTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->seed(DatabaseSeeder::class);
    }

    public function test_student_can_register_and_login(): void
    {
        $seng = Department::where('department_code', 'SENG')->firstOrFail();

        $register = $this->postJson('/api/auth/register', [
            'full_name' => 'Zainab Bello',
            'email' => 'zainab.bello@miva.edu.ng',
            'password' => 'SecretPass123!',
            'password_confirmation' => 'SecretPass123!',
            'matric_number' => '2023/A/SENG/0901',
            'department_id' => $seng->department_id,
            'faculty' => 'School of Computing',
            'programme' => 'B.Sc. Software Engineering',
            'level' => '400 Level',
        ]);

        $register->assertCreated()->assertJsonStructure(['token', 'user', 'student']);

        $login = $this->postJson('/api/auth/login', [
            'email' => 'zainab.bello@miva.edu.ng',
            'password' => 'SecretPass123!',
        ]);
        $login->assertOk()->assertJsonPath('user.email', 'zainab.bello@miva.edu.ng');
    }

    public function test_student_submission_prevents_duplicates_and_routes_to_all_units(): void
    {
        $studentUser = User::where('email', 'abubakar.yusuf@miva.edu.ng')->firstOrFail();
        $session = ClearanceSession::where('is_active', true)->firstOrFail();
        Sanctum::actingAs($studentUser);

        // Demo seeder already created Graduation Clearance for 2025/2026; second must fail with 409
        $duplicate = $this->postJson('/api/student/clearance-requests', [
            'session_id' => $session->session_id,
            'clearance_type' => 'Graduation Clearance',
            'justification' => 'Duplicate submission test attempt.',
            'declaration_accepted' => true,
        ]);
        $duplicate->assertStatus(409);

        // Different clearance type in same session succeeds
        $nysc = $this->postJson('/api/student/clearance-requests', [
            'session_id' => $session->session_id,
            'clearance_type' => 'NYSC Mobilisation Clearance',
            'justification' => 'Applying for NYSC mobilisation call-up verification.',
            'declaration_accepted' => true,
        ]);
        $nysc->assertCreated()->assertJsonPath('request.overall_status', 'pending');
    }

    public function test_staff_cannot_review_other_department_and_full_approval_workflow(): void
    {
        $studentUser = User::where('email', 'abubakar.yusuf@miva.edu.ng')->firstOrFail();
        $libOfficer = User::where('email', 'library.officer@miva.edu.ng')->firstOrFail();
        $burOfficer = User::where('email', 'bursary.officer@miva.edu.ng')->firstOrFail();
        $sadOfficer = User::where('email', 'studentaffairs.officer@miva.edu.ng')->firstOrFail();
        $regOfficer = User::where('email', 'registry.officer@miva.edu.ng')->firstOrFail();

        $burApproval = ClearanceApproval::whereHas('department', fn ($q) => $q->where('department_code', 'BUR'))
            ->firstOrFail();

        // Library officer must receive 403 when attempting to approve Bursary's task
        Sanctum::actingAs($libOfficer);
        $this->postJson("/api/staff/requests/{$burApproval->approval_id}/review", [
            'decision' => 'approved',
            'remarks' => 'Unauthorised attempt',
        ])->assertForbidden();

        // Bursary officer requests corrections -> overall becomes correction_required
        Sanctum::actingAs($burOfficer);
        $this->postJson("/api/staff/requests/{$burApproval->approval_id}/review", [
            'decision' => 'correction_required',
            'remarks' => 'Please upload clearer payment receipt.',
        ])->assertOk()->assertJsonPath('overall_status', 'correction_required');

        // Student resubmits
        Sanctum::actingAs($studentUser);
        $this->putJson("/api/student/clearance-requests/{$burApproval->request_id}/resubmit", [
            'justification' => 'Updated with verified RRR payment receipt.',
        ])->assertOk();

        // Remaining units approve -> overall becomes approved
        Sanctum::actingAs($burOfficer);
        $this->postJson("/api/staff/requests/{$burApproval->approval_id}/review", [
            'decision' => 'approved',
            'remarks' => 'Verified.',
        ])->assertOk();

        $sadApproval = ClearanceApproval::where('request_id', $burApproval->request_id)
            ->whereHas('department', fn ($q) => $q->where('department_code', 'SAD'))
            ->firstOrFail();
        Sanctum::actingAs($sadOfficer);
        $this->postJson("/api/staff/requests/{$sadApproval->approval_id}/review", [
            'decision' => 'approved',
            'remarks' => 'Cleared.',
        ])->assertOk();

        $regApproval = ClearanceApproval::where('request_id', $burApproval->request_id)
            ->whereHas('department', fn ($q) => $q->where('department_code', 'REG'))
            ->firstOrFail();
        Sanctum::actingAs($regOfficer);
        $this->postJson("/api/staff/requests/{$regApproval->approval_id}/review", [
            'decision' => 'approved',
            'remarks' => 'Final approval granted.',
        ])->assertOk()->assertJsonPath('overall_status', 'approved');
    }

    public function test_rejection_requires_reason_and_admin_can_manage_accounts(): void
    {
        $burOfficer = User::where('email', 'bursary.officer@miva.edu.ng')->firstOrFail();
        $burApproval = ClearanceApproval::whereHas('department', fn ($q) => $q->where('department_code', 'BUR'))
            ->firstOrFail();

        Sanctum::actingAs($burOfficer);
        $this->postJson("/api/staff/requests/{$burApproval->approval_id}/review", [
            'decision' => 'rejected',
            'remarks' => '',
        ])->assertStatus(422);

        $this->postJson("/api/staff/requests/{$burApproval->approval_id}/review", [
            'decision' => 'rejected',
            'remarks' => 'Outstanding convocation fee balance.',
        ])->assertOk()->assertJsonPath('overall_status', 'rejected');

        $admin = User::where('email', 'admin@miva.edu.ng')->firstOrFail();
        $staffRole = Role::where('role_name', 'departmental_staff')->firstOrFail();
        $lib = Department::where('department_code', 'LIB')->firstOrFail();

        Sanctum::actingAs($admin);
        $created = $this->postJson('/api/admin/users', [
            'full_name' => 'New Library Assistant',
            'email' => 'lib2@miva.edu.ng',
            'password' => 'StrongPass123!',
            'role_id' => $staffRole->role_id,
            'department_id' => $lib->department_id,
        ]);
        $created->assertCreated();
        $newId = $created->json('user_id');

        $this->patchJson("/api/admin/users/{$newId}/status", [
            'account_status' => 'inactive',
        ])->assertOk();
    }
}

<?php

namespace Database\Seeders;

use App\Models\ClearanceApproval;
use App\Models\ClearanceRequest;
use App\Models\ClearanceRequirement;
use App\Models\ClearanceSession;
use App\Models\Department;
use App\Models\Role;
use App\Models\Student;
use App\Models\User;
use App\Services\ClearanceWorkflowService;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\Hash;

class DatabaseSeeder extends Seeder
{
    public function run(): void
    {
        $adminRole = Role::firstOrCreate(['role_name' => 'admin'], [
            'display_name' => 'System Administrator',
            'description' => 'Manages users, roles, departments, requirements, sessions, and audit logs.',
        ]);
        $deptHeadRole = Role::firstOrCreate(['role_name' => 'department_head'], [
            'display_name' => 'Department Head',
            'description' => 'Leads an academic department or clearance unit and reviews student clearance requests.',
        ]);
        $staffRole = Role::firstOrCreate(['role_name' => 'departmental_staff'], [
            'display_name' => 'Departmental Officer',
            'description' => 'Authorised unit officer responsible for reviewing and processing assigned requests.',
        ]);
        $studentRole = Role::firstOrCreate(['role_name' => 'student'], [
            'display_name' => 'Student',
            'description' => 'University student permitted to maintain biodata and submit clearance applications.',
        ]);

        $seng = Department::firstOrCreate(['department_code' => 'SENG'], [
            'department_name' => 'Department of Software Engineering',
            'unit_type' => 'academic',
            'faculty' => 'School of Computing',
            'is_clearance_unit' => false,
            'location' => 'Block A, Academic Wing, Utako Campus',
            'description' => 'Verifies final-year project submission and academic standing.',
        ]);
        $cs = Department::firstOrCreate(['department_code' => 'CS'], [
            'department_name' => 'Department of Computer Science',
            'unit_type' => 'academic',
            'faculty' => 'School of Computing',
            'is_clearance_unit' => false,
            'location' => 'Block A, Academic Wing, Utako Campus',
            'description' => 'Verifies departmental academic and lab clearance.',
        ]);
        $cyb = Department::firstOrCreate(['department_code' => 'CYB'], [
            'department_name' => 'Department of Cyber Security',
            'unit_type' => 'academic',
            'faculty' => 'School of Computing',
            'is_clearance_unit' => false,
            'location' => 'Block B, Academic Wing, Utako Campus',
            'description' => 'Verifies security lab clearance and thesis deposit.',
        ]);
        $lib = Department::firstOrCreate(['department_code' => 'LIB'], [
            'department_name' => 'University Library',
            'unit_type' => 'administrative',
            'faculty' => 'Central Administration',
            'is_clearance_unit' => true,
            'location' => 'Central e-Library Complex, Ground Floor',
            'description' => 'Confirms zero overdue library books and digital thesis deposit.',
        ]);
        $bur = Department::firstOrCreate(['department_code' => 'BUR'], [
            'department_name' => 'Bursary Unit',
            'unit_type' => 'administrative',
            'faculty' => 'Central Administration',
            'is_clearance_unit' => true,
            'location' => 'Senate Building, Finance Wing, Room 104',
            'description' => 'Confirms settlement of tuition, convocation, and administrative levies.',
        ]);
        $sad = Department::firstOrCreate(['department_code' => 'SAD'], [
            'department_name' => 'Student Affairs Division',
            'unit_type' => 'administrative',
            'faculty' => 'Central Administration',
            'is_clearance_unit' => true,
            'location' => 'Student Centre, Ground Floor',
            'description' => 'Confirms ID card return, hostel handover, and alumni registration.',
        ]);
        $reg = Department::firstOrCreate(['department_code' => 'REG'], [
            'department_name' => 'Academic Registry & Exams',
            'unit_type' => 'administrative',
            'faculty' => 'Central Administration',
            'is_clearance_unit' => true,
            'location' => 'Senate Building, Registry Suite 202',
            'description' => 'Verifies final Senate academic transcript eligibility.',
        ]);

        $session2025 = ClearanceSession::firstOrCreate(['session_name' => '2025/2026 Academic Session'], [
            'is_active' => true,
            'starts_at' => '2026-07-01',
            'ends_at' => '2026-12-31',
        ]);

        ClearanceRequirement::firstOrCreate([
            'department_id' => $seng->department_id,
            'title' => 'Approved Final-Year Project Bound / PDF Copy',
        ], [
            'description' => 'Upload signed project approval page or repository confirmation receipt.',
            'clearance_type' => 'Graduation Clearance',
            'requires_document' => true,
            'is_mandatory' => true,
        ]);
        ClearanceRequirement::firstOrCreate([
            'department_id' => $bur->department_id,
            'title' => 'Tuition & Convocation Fee Payment Receipt',
        ], [
            'description' => 'Upload official Bursary payment receipt confirming zero balance.',
            'clearance_type' => 'All',
            'requires_document' => true,
            'is_mandatory' => true,
        ]);

        // Seed demo accounts ONLY in local/testing environments or when DEMO_SEED_PASSWORD is set
        $demoPassword = env('DEMO_SEED_PASSWORD');
        if (! $demoPassword && app()->environment('local', 'testing')) {
            $demoPassword = 'MivaClearance@2026';
        }

        if (! $demoPassword) {
            return;
        }

        $pw = Hash::make($demoPassword);

        User::firstOrCreate(['email' => 'admin@miva.edu.ng'], [
            'role_id' => $adminRole->role_id,
            'department_id' => null,
            'full_name' => 'Dr. Ibrahim Musa (Admin)',
            'password_hash' => $pw,
            'account_status' => 'active',
        ]);

        $sengStaff = User::firstOrCreate(['email' => 'seng.officer@miva.edu.ng'], [
            'role_id' => $deptHeadRole->role_id,
            'department_id' => $seng->department_id,
            'full_name' => 'Dr. Sadiq Abdullahi',
            'password_hash' => $pw,
            'account_status' => 'active',
        ]);
        $libStaff = User::firstOrCreate(['email' => 'library.officer@miva.edu.ng'], [
            'role_id' => $staffRole->role_id,
            'department_id' => $lib->department_id,
            'full_name' => 'Hajia Zainab Lawal',
            'password_hash' => $pw,
            'account_status' => 'active',
        ]);
        $burStaff = User::firstOrCreate(['email' => 'bursary.officer@miva.edu.ng'], [
            'role_id' => $staffRole->role_id,
            'department_id' => $bur->department_id,
            'full_name' => 'Mr. Tunde Adeyemi',
            'password_hash' => $pw,
            'account_status' => 'active',
        ]);
        User::firstOrCreate(['email' => 'studentaffairs.officer@miva.edu.ng'], [
            'role_id' => $staffRole->role_id,
            'department_id' => $sad->department_id,
            'full_name' => 'Mrs. Ngozi Eze',
            'password_hash' => $pw,
            'account_status' => 'active',
        ]);
        User::firstOrCreate(['email' => 'registry.officer@miva.edu.ng'], [
            'role_id' => $staffRole->role_id,
            'department_id' => $reg->department_id,
            'full_name' => 'Mallam Umar Farouk',
            'password_hash' => $pw,
            'account_status' => 'active',
        ]);

        $stuUser = User::firstOrCreate(['email' => 'abubakar.yusuf@miva.edu.ng'], [
            'role_id' => $studentRole->role_id,
            'department_id' => $seng->department_id,
            'full_name' => 'Abubakar Abubakar Yusuf',
            'password_hash' => $pw,
            'account_status' => 'active',
        ]);
        $student = Student::firstOrCreate(['user_id' => $stuUser->user_id], [
            'department_id' => $seng->department_id,
            'matric_number' => '2023/A/SENG/0125',
            'faculty' => 'School of Computing',
            'programme' => 'B.Sc. Software Engineering',
            'level' => '400 Level',
        ]);

        if (ClearanceRequest::count() === 0) {
            $workflow = app(ClearanceWorkflowService::class);
            $req = $workflow->submitRequest($student, $stuUser, [
                'session_id' => $session2025->session_id,
                'clearance_type' => 'Graduation Clearance',
                'justification' => 'Final-year graduating student clearance for B.Sc. Software Engineering.',
            ]);

            $sengApproval = ClearanceApproval::where('request_id', $req->request_id)
                ->where('department_id', $seng->department_id)
                ->first();
            if ($sengApproval) {
                $workflow->reviewApproval($sengApproval, $sengStaff, 'approved', 'Project report verified.');
            }
            $libApproval = ClearanceApproval::where('request_id', $req->request_id)
                ->where('department_id', $lib->department_id)
                ->first();
            if ($libApproval) {
                $workflow->reviewApproval($libApproval, $libStaff, 'approved', 'No overdue items.');
            }
        }
    }
}

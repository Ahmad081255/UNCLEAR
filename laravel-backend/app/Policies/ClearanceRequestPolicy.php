<?php

namespace App\Policies;

use App\Models\ClearanceRequest;
use App\Models\User;

class ClearanceRequestPolicy
{
    public function view(User $user, ClearanceRequest $request): bool
    {
        if ($user->hasRole('admin')) {
            return true;
        }
        if ($user->hasRole('student') && $user->student) {
            return (int) $request->student_id === (int) $user->student->student_id;
        }
        if ($user->hasRole('departmental_staff', 'department_head') && $user->department_id) {
            return $request->approvals()->where('department_id', $user->department_id)->exists();
        }
        return false;
    }
}

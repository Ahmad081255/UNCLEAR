<?php

namespace App\Policies;

use App\Models\ClearanceApproval;
use App\Models\User;

class ClearanceApprovalPolicy
{
    public function review(User $user, ClearanceApproval $approval): bool
    {
        return $user->hasRole('departmental_staff', 'department_head')
            && $user->account_status === 'active'
            && $user->department_id !== null
            && (int) $user->department_id === (int) $approval->department_id;
    }
}

<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class AuditLog extends Model
{
    protected $primaryKey = 'audit_id';

    protected $fillable = [
        'actor_user_id',
        'actor_name',
        'actor_role',
        'action',
        'target_type',
        'target_id',
        'details',
    ];
}

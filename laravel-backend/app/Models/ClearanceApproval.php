<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ClearanceApproval extends Model
{
    protected $primaryKey = 'approval_id';

    protected $fillable = [
        'request_id',
        'department_id',
        'reviewed_by',
        'decision',
        'remarks',
        'reviewed_at',
    ];

    protected $casts = [
        'reviewed_at' => 'datetime',
    ];

    public function clearanceRequest(): BelongsTo
    {
        return $this->belongsTo(ClearanceRequest::class, 'request_id', 'request_id');
    }

    public function department(): BelongsTo
    {
        return $this->belongsTo(Department::class, 'department_id', 'department_id');
    }

    public function reviewer(): BelongsTo
    {
        return $this->belongsTo(User::class, 'reviewed_by', 'user_id');
    }
}

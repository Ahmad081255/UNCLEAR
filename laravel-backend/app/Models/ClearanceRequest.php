<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

class ClearanceRequest extends Model
{
    protected $primaryKey = 'request_id';

    protected $fillable = [
        'reference_code',
        'student_id',
        'session_id',
        'clearance_type',
        'justification',
        'student_notes',
        'overall_status',
        'submitted_at',
        'completed_at',
    ];

    protected $casts = [
        'submitted_at' => 'datetime',
        'completed_at' => 'datetime',
    ];

    public function student(): BelongsTo
    {
        return $this->belongsTo(Student::class, 'student_id', 'student_id');
    }

    public function session(): BelongsTo
    {
        return $this->belongsTo(ClearanceSession::class, 'session_id', 'session_id');
    }

    public function approvals(): HasMany
    {
        return $this->hasMany(ClearanceApproval::class, 'request_id', 'request_id');
    }

    public function documents(): HasMany
    {
        return $this->hasMany(ClearanceDocument::class, 'request_id', 'request_id');
    }
}

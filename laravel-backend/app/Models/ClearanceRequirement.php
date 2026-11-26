<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ClearanceRequirement extends Model
{
    protected $primaryKey = 'requirement_id';

    protected $fillable = [
        'department_id',
        'title',
        'description',
        'clearance_type',
        'requires_document',
        'is_mandatory',
        'is_active',
    ];

    protected $casts = [
        'requires_document' => 'boolean',
        'is_mandatory' => 'boolean',
        'is_active' => 'boolean',
    ];

    public function department(): BelongsTo
    {
        return $this->belongsTo(Department::class, 'department_id', 'department_id');
    }
}

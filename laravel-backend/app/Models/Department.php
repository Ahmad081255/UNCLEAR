<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Department extends Model
{
    protected $primaryKey = 'department_id';

    protected $fillable = [
        'department_name',
        'department_code',
        'unit_type',
        'faculty',
        'is_clearance_unit',
        'is_active',
        'location',
        'description',
    ];

    protected $casts = [
        'is_clearance_unit' => 'boolean',
        'is_active' => 'boolean',
    ];

    public function users(): HasMany
    {
        return $this->hasMany(User::class, 'department_id', 'department_id');
    }

    public function students(): HasMany
    {
        return $this->hasMany(Student::class, 'department_id', 'department_id');
    }

    public function requirements(): HasMany
    {
        return $this->hasMany(ClearanceRequirement::class, 'department_id', 'department_id');
    }

    public function approvals(): HasMany
    {
        return $this->hasMany(ClearanceApproval::class, 'department_id', 'department_id');
    }
}

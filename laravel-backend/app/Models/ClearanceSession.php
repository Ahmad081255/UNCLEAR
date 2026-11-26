<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class ClearanceSession extends Model
{
    protected $primaryKey = 'session_id';

    protected $fillable = ['session_name', 'is_active', 'starts_at', 'ends_at'];

    protected $casts = [
        'is_active' => 'boolean',
        'starts_at' => 'date',
        'ends_at' => 'date',
    ];

    public function clearanceRequests(): HasMany
    {
        return $this->hasMany(ClearanceRequest::class, 'session_id', 'session_id');
    }
}

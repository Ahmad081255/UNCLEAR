<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

class ClearanceDocument extends Model
{
    protected $primaryKey = 'document_id';

    protected $fillable = [
        'request_id',
        'department_id',
        'requirement_id',
        'uploaded_by',
        'document_label',
        'original_name',
        'stored_name',
        'mime_type',
        'file_size',
    ];

    public function clearanceRequest(): BelongsTo
    {
        return $this->belongsTo(ClearanceRequest::class, 'request_id', 'request_id');
    }

    public function department(): BelongsTo
    {
        return $this->belongsTo(Department::class, 'department_id', 'department_id');
    }
}

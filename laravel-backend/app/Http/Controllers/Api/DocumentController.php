<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClearanceDocument;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;

class DocumentController extends Controller
{
    public function download(Request $request, int $docId)
    {
        $doc = ClearanceDocument::with('clearanceRequest.student', 'clearanceRequest.approvals')
            ->findOrFail($docId);

        $user = $request->user();
        $authorized = false;

        if ($user->hasRole('admin')) {
            $authorized = true;
        } elseif ($user->hasRole('student') && (int) $doc->clearanceRequest->student->user_id === (int) $user->user_id) {
            $authorized = true;
        } elseif ($user->hasRole('departmental_staff', 'department_head') && $user->department_id) {
            $authorized = $doc->clearanceRequest->approvals
                ->contains('department_id', $user->department_id);
        }

        if (! $authorized) {
            return response()->json(['message' => 'Forbidden.'], 403);
        }

        $path = 'clearance_uploads/' . basename($doc->stored_name);
        if (! Storage::disk('local')->exists($path)) {
            return response()->json(['message' => 'Document file missing.'], 404);
        }

        return Storage::disk('local')->download($path, $doc->original_name);
    }
}

<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClearanceDocument;
use App\Models\ClearanceRequest;
use App\Models\ClearanceRequirement;
use App\Services\ClearanceWorkflowService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;

class StudentController extends Controller
{
    public function __construct(private readonly ClearanceWorkflowService $workflow)
    {
    }

    public function updateProfile(Request $request): JsonResponse
    {
        $user = $request->user();
        $student = $user->student()->firstOrFail();

        $validated = $request->validate([
            'full_name' => ['required', 'string', 'min:3', 'max:100'],
            'matric_number' => ['required', 'string', 'max:50', 'unique:students,matric_number,' . $student->student_id . ',student_id'],
            'department_id' => ['required', 'integer', 'exists:departments,department_id'],
            'faculty' => ['required', 'string', 'max:150'],
            'programme' => ['required', 'string', 'max:120'],
            'level' => ['required', 'string', 'max:30'],
            'phone' => ['nullable', 'string', 'max:30'],
            'entry_year' => ['nullable', 'string', 'max:10'],
        ]);

        $user->update([
            'full_name' => trim($validated['full_name']),
            'department_id' => $validated['department_id'],
        ]);

        $student->update([
            'department_id' => $validated['department_id'],
            'matric_number' => strtoupper(trim($validated['matric_number'])),
            'faculty' => trim($validated['faculty']),
            'programme' => trim($validated['programme']),
            'level' => trim($validated['level']),
            'phone' => $validated['phone'] ?? null,
            'entry_year' => $validated['entry_year'] ?? null,
        ]);

        return response()->json([
            'message' => 'Student profile updated successfully.',
            'user' => $user->fresh(['role', 'department']),
            'student' => $student->fresh('department'),
        ]);
    }

    public function requirements(Request $request): JsonResponse
    {
        $student = $request->user()->student()->firstOrFail();
        $type = $request->query('clearance_type', '');

        $requirements = ClearanceRequirement::with('department')
            ->where('is_active', true)
            ->whereHas('department', function ($q) use ($student) {
                $q->where('is_active', true)
                    ->where(function ($sub) use ($student) {
                        $sub->where('is_clearance_unit', true)
                            ->orWhere('department_id', $student->department_id);
                    });
            })
            ->when($type !== '', fn ($q) => $q->whereIn('clearance_type', ['All', $type]))
            ->get();

        return response()->json(['requirements' => $requirements]);
    }

    public function index(Request $request): JsonResponse
    {
        $student = $request->user()->student()->firstOrFail();
        $requests = ClearanceRequest::with(['session', 'approvals.department', 'approvals.reviewer', 'documents.department'])
            ->where('student_id', $student->student_id)
            ->orderByDesc('submitted_at')
            ->get();

        return response()->json(['requests' => $requests]);
    }

    public function store(Request $request): JsonResponse
    {
        $user = $request->user();
        $student = $user->student()->firstOrFail();

        $validated = $request->validate([
            'session_id' => ['required', 'integer', 'exists:clearance_sessions,session_id'],
            'clearance_type' => ['required', 'string', 'max:100'],
            'justification' => ['required', 'string', 'min:10', 'max:2000'],
            'student_notes' => ['nullable', 'string', 'max:2000'],
            'declaration_accepted' => ['required', 'accepted'],
        ]);

        $clearanceRequest = $this->workflow->submitRequest($student, $user, $validated);

        return response()->json([
            'message' => 'Clearance application submitted and routed to all required units.',
            'request' => $clearanceRequest,
        ], 201);
    }

    public function show(Request $request, int $id): JsonResponse
    {
        $clearanceRequest = ClearanceRequest::with([
            'session',
            'student.user',
            'student.department',
            'approvals.department',
            'approvals.reviewer',
            'documents.department',
        ])->findOrFail($id);

        $this->authorize('view', $clearanceRequest);

        return response()->json(['request' => $clearanceRequest]);
    }

    public function resubmit(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $clearanceRequest = ClearanceRequest::findOrFail($id);

        if ((int) $clearanceRequest->student_id !== (int) $user->student->student_id) {
            return response()->json(['message' => 'Forbidden.'], 403);
        }
        if ($clearanceRequest->overall_status !== 'correction_required') {
            return response()->json(['message' => 'Resubmission is only allowed when corrections are requested.'], 422);
        }

        $validated = $request->validate([
            'justification' => ['required', 'string', 'min:10', 'max:2000'],
            'student_notes' => ['nullable', 'string', 'max:2000'],
        ]);

        $updated = $this->workflow->resubmitAfterCorrection($clearanceRequest, $user, $validated);
        return response()->json([
            'message' => 'Corrected clearance information resubmitted for review.',
            'request' => $updated,
        ]);
    }

    public function uploadDocument(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $clearanceRequest = ClearanceRequest::findOrFail($id);

        if ((int) $clearanceRequest->student_id !== (int) $user->student->student_id) {
            return response()->json(['message' => 'Forbidden.'], 403);
        }
        if ($clearanceRequest->overall_status === 'approved') {
            return response()->json(['message' => 'Cannot modify documents on an approved request.'], 422);
        }

        $validated = $request->validate([
            'document' => ['required', 'file', 'mimes:pdf,jpg,jpeg,png', 'max:5120'],
            'document_label' => ['required', 'string', 'max:150'],
            'department_id' => ['nullable', 'integer', 'exists:departments,department_id'],
            'requirement_id' => ['nullable', 'integer', 'exists:clearance_requirements,requirement_id'],
        ]);

        $file = $request->file('document');
        $storedName = Str::uuid() . '.' . $file->getClientOriginalExtension();
        $file->storeAs('clearance_uploads', $storedName, 'local');

        ClearanceDocument::create([
            'request_id' => $clearanceRequest->request_id,
            'department_id' => $validated['department_id'] ?? null,
            'requirement_id' => $validated['requirement_id'] ?? null,
            'uploaded_by' => $user->user_id,
            'document_label' => trim($validated['document_label']),
            'original_name' => $file->getClientOriginalName(),
            'stored_name' => $storedName,
            'mime_type' => $file->getClientMimeType(),
            'file_size' => $file->getSize(),
        ]);

        return response()->json([
            'message' => 'Supporting document uploaded successfully.',
            'documents' => $clearanceRequest->documents()->with('department')->get(),
        ], 201);
    }

    public function deleteDocument(Request $request, int $docId): JsonResponse
    {
        $doc = ClearanceDocument::with('clearanceRequest')->findOrFail($docId);
        if ((int) $doc->clearanceRequest->student_id !== (int) $request->user()->student->student_id) {
            return response()->json(['message' => 'Forbidden.'], 403);
        }
        if ($doc->clearanceRequest->overall_status === 'approved') {
            return response()->json(['message' => 'Cannot delete documents on an approved request.'], 422);
        }

        Storage::disk('local')->delete('clearance_uploads/' . basename($doc->stored_name));
        $doc->delete();

        return response()->json(['message' => 'Document removed.']);
    }

    public function summary(Request $request, int $id): JsonResponse
    {
        $clearanceRequest = ClearanceRequest::with([
            'session',
            'student.user',
            'student.department',
            'approvals.department',
            'approvals.reviewer',
        ])->findOrFail($id);

        if ((int) $clearanceRequest->student_id !== (int) $request->user()->student->student_id) {
            return response()->json(['message' => 'Forbidden.'], 403);
        }

        $allApproved = $clearanceRequest->approvals->isNotEmpty()
            && $clearanceRequest->approvals->every(fn ($a) => $a->decision === 'approved');

        if ($clearanceRequest->overall_status !== 'approved' || ! $allApproved) {
            return response()->json([
                'message' => 'Summary certificate is only available after all required units approve.',
            ], 422);
        }

        return response()->json([
            'summary' => [
                'institution' => [
                    'institution_name' => config('clearance.institution_name'),
                    'institution_short' => config('clearance.institution_short'),
                    'institution_address' => config('clearance.institution_address'),
                    'registrar_name' => config('clearance.registrar_name'),
                ],
                'request' => $clearanceRequest,
                'verified_at' => now()->toIso8601String(),
            ],
        ]);
    }
}

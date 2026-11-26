<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ClearanceApproval;
use App\Models\ClearanceRequirement;
use App\Services\ClearanceWorkflowService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class StaffController extends Controller
{
    public function __construct(private readonly ClearanceWorkflowService $workflow)
    {
    }

    public function dashboard(Request $request): JsonResponse
    {
        $deptId = $request->user()->department_id;
        if (! $deptId) {
            return response()->json(['message' => 'Staff account has no assigned department.'], 422);
        }

        $base = ClearanceApproval::where('department_id', $deptId);
        $counts = [
            'total' => (clone $base)->count(),
            'pending' => (clone $base)->where('decision', 'pending')->count(),
            'approved' => (clone $base)->where('decision', 'approved')->count(),
            'rejected' => (clone $base)->where('decision', 'rejected')->count(),
            'correction_required' => (clone $base)->where('decision', 'correction_required')->count(),
        ];

        $recent = ClearanceApproval::with([
            'clearanceRequest.session',
            'clearanceRequest.student.user',
            'clearanceRequest.student.department',
        ])
            ->where('department_id', $deptId)
            ->orderByRaw("CASE WHEN decision = 'pending' THEN 0 ELSE 1 END")
            ->orderByDesc('created_at')
            ->limit(10)
            ->get();

        return response()->json([
            'counts' => $counts,
            'recent_tasks' => $recent,
        ]);
    }

    public function index(Request $request): JsonResponse
    {
        $deptId = $request->user()->department_id;
        if (! $deptId) {
            return response()->json(['message' => 'Staff account has no assigned department.'], 422);
        }

        $q = trim((string) $request->query('q', ''));
        $decision = (string) $request->query('decision', 'all');
        $sessionId = (string) $request->query('session_id', 'all');

        $tasks = ClearanceApproval::with([
            'reviewer',
            'clearanceRequest.session',
            'clearanceRequest.student.user',
            'clearanceRequest.student.department',
        ])
            ->where('department_id', $deptId)
            ->when($decision !== 'all', fn ($query) => $query->where('decision', $decision))
            ->when(
                $sessionId !== 'all' && is_numeric($sessionId),
                fn ($query) => $query->whereHas('clearanceRequest', fn ($r) => $r->where('session_id', (int) $sessionId))
            )
            ->when($q !== '', function ($query) use ($q) {
                $query->whereHas('clearanceRequest', function ($r) use ($q) {
                    $r->where('reference_code', 'like', "%{$q}%")
                        ->orWhereHas('student', function ($s) use ($q) {
                            $s->where('matric_number', 'like', "%{$q}%")
                                ->orWhere('programme', 'like', "%{$q}%")
                                ->orWhereHas('user', fn ($u) => $u->where('full_name', 'like', "%{$q}%"));
                        });
                });
            })
            ->orderByRaw("CASE WHEN decision = 'pending' THEN 0 ELSE 1 END")
            ->orderByDesc('created_at')
            ->get();

        return response()->json(['requests' => $tasks]);
    }

    public function show(Request $request, int $approvalId): JsonResponse
    {
        $approval = ClearanceApproval::with([
            'department',
            'reviewer',
            'clearanceRequest.session',
            'clearanceRequest.student.user',
            'clearanceRequest.student.department',
            'clearanceRequest.approvals.department',
            'clearanceRequest.approvals.reviewer',
            'clearanceRequest.documents.department',
        ])->findOrFail($approvalId);

        if ((int) $approval->department_id !== (int) $request->user()->department_id) {
            return response()->json([
                'message' => 'Forbidden: You are not authorised to view requests for another department.',
            ], 403);
        }

        $unitRequirements = ClearanceRequirement::where('department_id', $approval->department_id)
            ->where('is_active', true)
            ->get();

        return response()->json([
            'approval' => $approval,
            'request' => $approval->clearanceRequest,
            'unit_requirements' => $unitRequirements,
        ]);
    }

    public function review(Request $request, int $approvalId): JsonResponse
    {
        $approval = ClearanceApproval::with('department')->findOrFail($approvalId);

        // Policy enforcement: staff cannot approve/reject requests outside their assigned unit
        $this->authorize('review', $approval);

        $validated = $request->validate([
            'decision' => ['required', Rule::in(['approved', 'rejected', 'correction_required'])],
            'remarks' => [
                Rule::requiredIf(fn () => in_array($request->input('decision'), ['rejected', 'correction_required'], true)),
                'nullable',
                'string',
                'min:5',
                'max:2000',
            ],
        ]);

        $updatedRequest = $this->workflow->reviewApproval(
            $approval,
            $request->user(),
            $validated['decision'],
            $validated['remarks'] ?? null
        );

        return response()->json([
            'message' => 'Clearance decision recorded.',
            'overall_status' => $updatedRequest->overall_status,
            'request' => $updatedRequest,
        ]);
    }
}

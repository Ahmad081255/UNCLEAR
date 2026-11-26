<?php

namespace App\Services;

use App\Mail\ClearanceStatusMail;
use App\Models\AuditLog;
use App\Models\ClearanceApproval;
use App\Models\ClearanceRequest;
use App\Models\ClearanceSession;
use App\Models\Department;
use App\Models\Notification;
use App\Models\Student;
use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Symfony\Component\HttpKernel\Exception\ConflictHttpException;

class ClearanceWorkflowService
{
    public function submitRequest(Student $student, User $actor, array $payload): ClearanceRequest
    {
        $session = ClearanceSession::where('session_id', $payload['session_id'])
            ->where('is_active', true)
            ->firstOrFail();

        $duplicate = ClearanceRequest::where('student_id', $student->student_id)
            ->where('session_id', $session->session_id)
            ->where('clearance_type', $payload['clearance_type'])
            ->where('overall_status', '!=', 'rejected')
            ->first();

        if ($duplicate) {
            throw new ConflictHttpException(
                "Duplicate submission blocked: active request {$duplicate->reference_code} already exists for {$session->session_name}."
            );
        }

        $units = Department::where('is_active', true)
            ->where(function ($q) use ($student) {
                $q->where('department_id', $student->department_id)
                    ->orWhere('is_clearance_unit', true);
            })
            ->orderBy('unit_type')
            ->orderBy('department_id')
            ->get();

        return DB::transaction(function () use ($student, $actor, $session, $payload, $units) {
            $short = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', config('clearance.institution_short', 'MIVA')));
            $seq = str_pad((string) (ClearanceRequest::count() + 1), 4, '0', STR_PAD_LEFT);
            $ref = sprintf('%s-CLR-%s-%s-%s', $short, date('Y'), $seq, strtoupper(Str::random(4)));

            $request = ClearanceRequest::create([
                'reference_code' => $ref,
                'student_id' => $student->student_id,
                'session_id' => $session->session_id,
                'clearance_type' => $payload['clearance_type'],
                'justification' => $payload['justification'],
                'student_notes' => $payload['student_notes'] ?? null,
                'overall_status' => 'pending',
                'submitted_at' => now(),
            ]);

            foreach ($units as $unit) {
                ClearanceApproval::create([
                    'request_id' => $request->request_id,
                    'department_id' => $unit->department_id,
                    'decision' => 'pending',
                ]);
            }

            $this->recalculateOverallStatus($request);

            Notification::create([
                'user_id' => $actor->user_id,
                'request_id' => $request->request_id,
                'title' => 'Clearance Request Submitted',
                'message' => "Request {$ref} has been routed to {$units->count()} university units.",
                'type' => 'info',
            ]);

            AuditLog::create([
                'actor_user_id' => $actor->user_id,
                'actor_name' => $actor->full_name,
                'actor_role' => $actor->role->role_name,
                'action' => 'CLEARANCE_SUBMITTED',
                'target_type' => 'clearance_request',
                'target_id' => $request->request_id,
                'details' => "Submitted {$ref} ({$payload['clearance_type']}) for {$session->session_name}.",
            ]);

            DB::afterCommit(function () use ($actor, $ref, $payload, $session, $units) {
                if (config('mail.mailers.smtp.username')) {
                    Mail::to($actor->email)->queue(new ClearanceStatusMail(
                        recipientName: $actor->full_name,
                        subjectLine: "Clearance Request Submitted ({$ref})",
                        headingText: 'Clearance Application Routed for Review',
                        bodyMessage: "Your {$payload['clearance_type']} request has been routed to {$units->count()} university units.",
                        referenceCode: $ref,
                        statusLabel: 'Pending Departmental Review',
                        details: [
                            'Clearance Type' => (string) $payload['clearance_type'],
                            'Academic Session' => $session->session_name,
                        ],
                    ));
                }
            });

            return $request->fresh(['approvals.department', 'approvals.reviewer', 'documents', 'session']);
        });
    }

    public function reviewApproval(ClearanceApproval $approval, User $staff, string $decision, ?string $remarks): ClearanceRequest
    {
        return DB::transaction(function () use ($approval, $staff, $decision, $remarks) {
            $approval->update([
                'decision' => $decision,
                'reviewed_by' => $staff->user_id,
                'remarks' => $remarks,
                'reviewed_at' => now(),
            ]);

            $request = $approval->clearanceRequest()->with('student.user')->firstOrFail();
            $nextOverall = $this->recalculateOverallStatus($request);
            $unitName = $approval->department->department_name;

            $notifType = match ($decision) {
                'approved' => 'success',
                'correction_required' => 'warning',
                'rejected' => 'error',
                default => 'info',
            };

            Notification::create([
                'user_id' => $request->student->user_id,
                'request_id' => $request->request_id,
                'title' => match ($decision) {
                    'approved' => "{$unitName} Approved Your Request",
                    'correction_required' => "Correction Requested by {$unitName}",
                    'rejected' => "Clearance Rejected by {$unitName}",
                },
                'message' => $remarks
                    ? "{$request->reference_code}: {$remarks}"
                    : "{$request->reference_code} updated by {$unitName}.",
                'type' => $notifType,
            ]);

            if ($nextOverall === 'approved') {
                Notification::create([
                    'user_id' => $request->student->user_id,
                    'request_id' => $request->request_id,
                    'title' => 'Final Clearance Approved',
                    'message' => "All required university units approved {$request->reference_code}.",
                    'type' => 'success',
                ]);
            }

            AuditLog::create([
                'actor_user_id' => $staff->user_id,
                'actor_name' => $staff->full_name,
                'actor_role' => $staff->role->role_name,
                'action' => match ($decision) {
                    'approved' => 'APPROVAL_DECISION',
                    'rejected' => 'APPROVAL_REJECTED',
                    default => 'CORRECTION_REQUESTED',
                },
                'target_type' => 'clearance_approval',
                'target_id' => $approval->approval_id,
                'details' => "{$unitName} marked {$request->reference_code} as {$decision}. Overall status: {$nextOverall}.",
            ]);

            $studentUser = $request->student->user;
            DB::afterCommit(function () use ($studentUser, $request, $unitName, $decision, $remarks, $nextOverall) {
                if (config('mail.mailers.smtp.username') && $studentUser?->email) {
                    Mail::to($studentUser->email)->queue(new ClearanceStatusMail(
                        recipientName: $studentUser->full_name,
                        subjectLine: "{$unitName}: " . strtoupper(str_replace('_', ' ', $decision)) . " ({$request->reference_code})",
                        headingText: "{$unitName} Updated Your Clearance Request",
                        bodyMessage: $remarks
                            ? "{$unitName} recorded status '{$decision}' with remarks: {$remarks}"
                            : "{$unitName} recorded status '{$decision}' on your clearance request.",
                        referenceCode: $request->reference_code,
                        statusLabel: strtoupper(str_replace('_', ' ', $decision)),
                        details: ['Reviewing Unit' => $unitName, 'Overall Status' => strtoupper($nextOverall)],
                    ));

                    if ($nextOverall === 'approved') {
                        Mail::to($studentUser->email)->queue(new ClearanceStatusMail(
                            recipientName: $studentUser->full_name,
                            subjectLine: "Final Clearance Approved — Certificate Ready ({$request->reference_code})",
                            headingText: 'Final University Clearance Approved',
                            bodyMessage: "All required university units approved {$request->reference_code}. Your printable clearance summary is ready.",
                            referenceCode: $request->reference_code,
                            statusLabel: 'FINAL CLEARANCE APPROVED',
                        ));
                    }
                }
            });

            return $request->fresh(['approvals.department', 'approvals.reviewer', 'documents', 'session']);
        });
    }

    public function resubmitAfterCorrection(ClearanceRequest $request, User $studentUser, array $payload): ClearanceRequest
    {
        return DB::transaction(function () use ($request, $studentUser, $payload) {
            $request->update([
                'justification' => $payload['justification'],
                'student_notes' => $payload['student_notes'] ?? $request->student_notes,
            ]);

            $request->approvals()
                ->where('decision', 'correction_required')
                ->update([
                    'decision' => 'pending',
                    'reviewed_by' => null,
                    'reviewed_at' => null,
                    'remarks' => 'Corrections submitted by student; awaiting unit re-review.',
                ]);

            $nextOverall = $this->recalculateOverallStatus($request);

            AuditLog::create([
                'actor_user_id' => $studentUser->user_id,
                'actor_name' => $studentUser->full_name,
                'actor_role' => 'student',
                'action' => 'CLEARANCE_RESUBMITTED',
                'target_type' => 'clearance_request',
                'target_id' => $request->request_id,
                'details' => "Resubmitted {$request->reference_code} after corrections. Status: {$nextOverall}.",
            ]);

            DB::afterCommit(function () use ($studentUser, $request) {
                if (config('mail.mailers.smtp.username') && $studentUser->email) {
                    Mail::to($studentUser->email)->queue(new ClearanceStatusMail(
                        recipientName: $studentUser->full_name,
                        subjectLine: "Corrections Resubmitted ({$request->reference_code})",
                        headingText: 'Corrected Clearance Information Resubmitted',
                        bodyMessage: "Your updated details for {$request->reference_code} have been returned to the requesting unit(s) for review.",
                        referenceCode: $request->reference_code,
                        statusLabel: 'AWAITING UNIT RE-REVIEW',
                    ));
                }
            });

            return $request->fresh(['approvals.department', 'approvals.reviewer', 'documents', 'session']);
        });
    }

    public function recalculateOverallStatus(ClearanceRequest $request): string
    {
        $decisions = $request->approvals()->pluck('decision')->all();

        if (empty($decisions)) {
            $next = 'pending';
        } elseif (in_array('rejected', $decisions, true)) {
            $next = 'rejected';
        } elseif (count(array_unique($decisions)) === 1 && $decisions[0] === 'approved') {
            $next = 'approved';
        } elseif (in_array('correction_required', $decisions, true)) {
            $next = 'correction_required';
        } elseif (in_array('approved', $decisions, true)) {
            $next = 'in_progress';
        } else {
            $next = 'pending';
        }

        $request->update([
            'overall_status' => $next,
            'completed_at' => $next === 'approved' ? now() : null,
        ]);

        return $next;
    }
}

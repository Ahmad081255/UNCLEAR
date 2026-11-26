<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('clearance_requests', function (Blueprint $table) {
            $table->id('request_id');
            $table->string('reference_code', 60)->unique();
            $table->foreignId('student_id')->constrained('students', 'student_id')->cascadeOnDelete();
            $table->foreignId('session_id')->constrained('clearance_sessions', 'session_id')->restrictOnDelete();
            $table->string('clearance_type', 100);
            $table->text('justification');
            $table->text('student_notes')->nullable();
            $table->enum('overall_status', ['pending', 'in_progress', 'correction_required', 'approved', 'rejected'])
                ->default('pending')
                ->index();
            $table->timestamp('submitted_at')->useCurrent();
            $table->timestamp('completed_at')->nullable();
            $table->timestamps();

            $table->index(['student_id', 'session_id', 'clearance_type'], 'idx_student_session_type');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('clearance_requests');
    }
};

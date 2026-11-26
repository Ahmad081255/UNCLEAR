<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        // Corrected from Chapter 3 Table 3.6: reviewed_by and reviewed_at are nullable until reviewed;
        // unique constraint prevents duplicate approval rows for the same request and unit.
        Schema::create('clearance_approvals', function (Blueprint $table) {
            $table->id('approval_id');
            $table->foreignId('request_id')->constrained('clearance_requests', 'request_id')->cascadeOnDelete();
            $table->foreignId('department_id')->constrained('departments', 'department_id')->restrictOnDelete();
            $table->foreignId('reviewed_by')->nullable()->constrained('users', 'user_id')->nullOnDelete();
            $table->enum('decision', ['pending', 'approved', 'rejected', 'correction_required'])
                ->default('pending');
            $table->text('remarks')->nullable();
            $table->timestamp('reviewed_at')->nullable();
            $table->timestamps();

            $table->unique(['request_id', 'department_id'], 'uq_request_department');
            $table->index(['department_id', 'decision'], 'idx_dept_decision');
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('clearance_approvals');
    }
};

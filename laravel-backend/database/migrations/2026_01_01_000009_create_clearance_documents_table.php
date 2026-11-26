<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('clearance_documents', function (Blueprint $table) {
            $table->id('document_id');
            $table->foreignId('request_id')->constrained('clearance_requests', 'request_id')->cascadeOnDelete();
            $table->foreignId('department_id')->nullable()->constrained('departments', 'department_id')->nullOnDelete();
            $table->foreignId('requirement_id')->nullable()->constrained('clearance_requirements', 'requirement_id')->nullOnDelete();
            $table->foreignId('uploaded_by')->constrained('users', 'user_id')->cascadeOnDelete();
            $table->string('document_label', 150);
            $table->string('original_name', 255);
            $table->string('stored_name', 255)->unique();
            $table->string('mime_type', 100);
            $table->unsignedBigInteger('file_size');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('clearance_documents');
    }
};

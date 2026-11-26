<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('clearance_requirements', function (Blueprint $table) {
            $table->id('requirement_id');
            $table->foreignId('department_id')->constrained('departments', 'department_id')->cascadeOnDelete();
            $table->string('title', 150);
            $table->text('description');
            $table->string('clearance_type', 100)->default('All');
            $table->boolean('requires_document')->default(false);
            $table->boolean('is_mandatory')->default(true);
            $table->boolean('is_active')->default(true)->index();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('clearance_requirements');
    }
};

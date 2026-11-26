<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('students', function (Blueprint $table) {
            $table->id('student_id');
            $table->foreignId('user_id')->unique()->constrained('users', 'user_id')->cascadeOnDelete();
            $table->foreignId('department_id')->constrained('departments', 'department_id')->restrictOnDelete();
            $table->string('matric_number', 50)->unique();
            $table->string('faculty', 150);
            $table->string('programme', 120);
            $table->string('level', 30);
            $table->string('phone', 30)->nullable();
            $table->string('entry_year', 10)->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('students');
    }
};

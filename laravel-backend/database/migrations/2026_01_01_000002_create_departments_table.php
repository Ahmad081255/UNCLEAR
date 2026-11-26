<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('departments', function (Blueprint $table) {
            $table->id('department_id');
            $table->string('department_name', 120)->unique();
            $table->string('department_code', 20)->unique();
            $table->enum('unit_type', ['academic', 'administrative'])->index();
            $table->string('faculty', 150)->nullable();
            $table->boolean('is_clearance_unit')->default(false)->index();
            $table->boolean('is_active')->default(true)->index();
            $table->string('location', 150);
            $table->text('description')->nullable();
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('departments');
    }
};

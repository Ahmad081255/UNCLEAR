<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration {
    public function up(): void
    {
        Schema::create('audit_logs', function (Blueprint $table) {
            $table->id('audit_id');
            $table->foreignId('actor_user_id')->nullable()->constrained('users', 'user_id')->nullOnDelete();
            $table->string('actor_name', 120);
            $table->string('actor_role', 50);
            $table->string('action', 80)->index();
            $table->string('target_type', 80);
            $table->unsignedBigInteger('target_id')->nullable();
            $table->text('details');
            $table->timestamps();
        });

        Schema::create('system_settings', function (Blueprint $table) {
            $table->string('setting_key', 100)->primary();
            $table->text('setting_value');
            $table->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('system_settings');
        Schema::dropIfExists('audit_logs');
    }
};

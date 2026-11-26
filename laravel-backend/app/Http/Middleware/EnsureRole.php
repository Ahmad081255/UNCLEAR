<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureRole
{
    public function handle(Request $request, Closure $next, string ...$roles): Response
    {
        $user = $request->user();
        if (! $user || ! $user->hasRole(...$roles)) {
            return response()->json([
                'message' => 'Forbidden: Your role does not have permission to perform this action.',
            ], 403);
        }

        return $next($request);
    }
}

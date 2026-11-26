<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class EnsureUserIsActive
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if ($user && $user->account_status !== 'active') {
            return response()->json([
                'message' => 'Your account has been deactivated. Contact the system administrator.',
            ], 403);
        }

        return $next($request);
    }
}

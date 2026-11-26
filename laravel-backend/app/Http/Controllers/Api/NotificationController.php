<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Notification;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

class NotificationController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $query = Notification::where('user_id', $request->user()->user_id)
            ->orderByDesc('created_at');

        if ($request->query('unread_only') === '1') {
            $query->where('is_read', false);
        }

        return response()->json([
            'notifications' => $query->limit(100)->get(),
            'unread_count' => Notification::where('user_id', $request->user()->user_id)
                ->where('is_read', false)
                ->count(),
        ]);
    }

    public function markRead(Request $request, int $id): JsonResponse
    {
        $notif = Notification::findOrFail($id);
        if ((int) $notif->user_id !== (int) $request->user()->user_id) {
            return response()->json(['message' => 'Forbidden.'], 403);
        }
        $notif->update(['is_read' => true, 'read_at' => now()]);
        return response()->json(['message' => 'Notification marked as read.']);
    }

    public function markAllRead(Request $request): JsonResponse
    {
        Notification::where('user_id', $request->user()->user_id)
            ->where('is_read', false)
            ->update(['is_read' => true, 'read_at' => now()]);

        return response()->json(['message' => 'All notifications marked as read.']);
    }
}

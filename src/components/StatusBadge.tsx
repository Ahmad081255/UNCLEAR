import { AlertTriangle, CheckCircle2, Clock, RefreshCw, XCircle } from 'lucide-react';
import type { ApprovalDecision, ClearanceStatus } from '../types.ts';

interface StatusIndicatorProps {
  status: ClearanceStatus | ApprovalDecision | string;
}

const STATUS_MAP: Record<
  string,
  { label: string; colorClass: string; Icon: typeof Clock }
> = {
  approved: {
    label: 'Approved',
    colorClass: 'text-emerald-700',
    Icon: CheckCircle2,
  },
  pending: {
    label: 'Pending Review',
    colorClass: 'text-slate-600',
    Icon: Clock,
  },
  in_progress: {
    label: 'In Progress',
    colorClass: 'text-teal-700',
    Icon: RefreshCw,
  },
  correction_required: {
    label: 'Correction Required',
    colorClass: 'text-amber-700',
    Icon: AlertTriangle,
  },
  rejected: {
    label: 'Rejected',
    colorClass: 'text-red-700',
    Icon: XCircle,
  },
  active: {
    label: 'Active',
    colorClass: 'text-emerald-700',
    Icon: CheckCircle2,
  },
  inactive: {
    label: 'Inactive',
    colorClass: 'text-slate-500',
    Icon: XCircle,
  },
};

export function StatusIndicator({ status }: StatusIndicatorProps) {
  const meta = STATUS_MAP[status] ?? {
    label: status.replace(/_/g, ' '),
    colorClass: 'text-slate-700',
    Icon: Clock,
  };
  const { Icon } = meta;

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${meta.colorClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
    </span>
  );
}

export function formatDateTime(value?: string | null): string {
  if (!value) return '—';
  const normalized = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('en-NG', {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

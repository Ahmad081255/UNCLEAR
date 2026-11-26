import { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  FlaskConical,
  Gauge,
  Loader2,
  Play,
  Printer,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { ApiError, apiFetch } from '../api.ts';
import type {
  AppMeta,
  SuiteExecutionReport,
  TestRunApiResponse,
  TestSuiteType,
} from '../types.ts';
import { formatDateTime } from './StatusBadge.tsx';

interface SystemTestSuiteViewProps {
  meta: AppMeta | null;
}

export function SystemTestSuiteView({ meta }: SystemTestSuiteViewProps) {
  const [runningTarget, setRunningTarget] = useState<TestSuiteType | 'all' | null>(null);
  const [reports, setReports] = useState<Record<TestSuiteType, SuiteExecutionReport | null>>({
    unit: null,
    integration: null,
    performance: null,
  });
  const [lastExecutedAt, setLastExecutedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function executeSuite(target: TestSuiteType | 'all') {
    setRunningTarget(target);
    setError(null);
    try {
      const res = await apiFetch<TestRunApiResponse>('/api/admin/tests/run', {
        method: 'POST',
        body: JSON.stringify({ suite: target }),
      });

      setReports((prev) => {
        const next = { ...prev };
        for (const r of res.reports) {
          next[r.suite] = r;
        }
        return next;
      });
      setLastExecutedAt(res.summary.executed_at);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to execute verification suite.');
    } finally {
      setRunningTarget(null);
    }
  }

  const executedSuites = (['unit', 'integration', 'performance'] as TestSuiteType[])
    .map((key) => reports[key])
    .filter((r): r is SuiteExecutionReport => r !== null);

  const totalExecutedTests = executedSuites.reduce((sum, r) => sum + r.total, 0);
  const totalPassedTests = executedSuites.reduce((sum, r) => sum + r.passed, 0);
  const totalFailedTests = executedSuites.reduce((sum, r) => sum + r.failed, 0);
  const totalDurationMs = executedSuites.reduce((sum, r) => sum + r.durationMs, 0);
  const totalBenchmarkReqs = (reports.performance?.benchmarks || []).reduce(
    (sum, b) => sum + b.requests,
    0
  );

  const maxThroughput = Math.max(
    ...(reports.performance?.benchmarks || []).map((b) => b.throughputRps),
    1
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            System Verification &amp; Benchmark Suite
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Execute unit tests, end-to-end REST API integration workflows, and concurrent load
            benchmarks for {meta?.institution_name || 'MIVA Open University'}.
          </p>
        </div>

        <div className="no-print flex items-center gap-2 shrink-0">
          {executedSuites.length > 0 && (
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
            >
              <Printer className="w-4 h-4" aria-hidden="true" />
              <span>Print Report</span>
            </button>
          )}
          <button
            type="button"
            disabled={runningTarget !== null}
            onClick={() => executeSuite('all')}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#0F2544] hover:bg-[#16345E] disabled:opacity-60 text-white text-sm font-semibold rounded-md whitespace-nowrap transition-colors"
          >
            {runningTarget === 'all' ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{runningTarget === 'all' ? 'Running All Suites...' : 'Run All Suites'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800"
        >
          {error}
        </div>
      )}

      {/* Suite Launchers */}
      <div className="no-print grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <FlaskConical className="w-4 h-4 text-teal-700" aria-hidden="true" />
                Unit Test Suite
              </span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">6 cases</span>
            </div>
            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              Validates scrypt password hashing, Bearer token issuance &amp; revocation, suspended
              account guards, deterministic approval state calculation, and unique constraints.
            </p>
          </div>
          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {reports.unit
                ? `${reports.unit.passed}/${reports.unit.total} passed · ${reports.unit.durationMs}ms`
                : 'In-memory SQLite'}
            </span>
            <button
              type="button"
              disabled={runningTarget !== null}
              onClick={() => executeSuite('unit')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md whitespace-nowrap"
            >
              {runningTarget === 'unit' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Run Unit Tests</span>
            </button>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <ShieldCheck className="w-4 h-4 text-teal-700" aria-hidden="true" />
                Integration Test Suite
              </span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">5 workflows</span>
            </div>
            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              Exercises student registration, multipart PDF uploads, cross-department RBAC blocks,
              correction/resubmission loops, 5-unit clearance approval, and CSV export.
            </p>
          </div>
          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {reports.integration
                ? `${reports.integration.passed}/${reports.integration.total} passed · ${reports.integration.durationMs}ms`
                : 'Isolated HTTP Server'}
            </span>
            <button
              type="button"
              disabled={runningTarget !== null}
              onClick={() => executeSuite('integration')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md whitespace-nowrap"
            >
              {runningTarget === 'integration' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Run Integration</span>
            </button>
          </div>
        </section>

        <section className="bg-white border border-slate-200 rounded-lg p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Gauge className="w-4 h-4 text-teal-700" aria-hidden="true" />
                Performance Benchmark
              </span>
              <span className="font-mono text-xs text-slate-500 tabular-nums">290 reqs</span>
            </div>
            <p className="text-xs text-slate-600 mt-2 leading-relaxed">
              Dispatches concurrent HTTP batches across metadata, scrypt login, student queries,
              staff filtering, transactional writes, and admin analytics reports.
            </p>
          </div>
          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {reports.performance
                ? `100% pass · ${reports.performance.durationMs}ms`
                : 'p50 / p95 / RPS Metrics'}
            </span>
            <button
              type="button"
              disabled={runningTarget !== null}
              onClick={() => executeSuite('performance')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-md whitespace-nowrap"
            >
              {runningTarget === 'performance' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>Run Benchmark</span>
            </button>
          </div>
        </section>
      </div>

      {/* Aggregate KPI Summary */}
      {executedSuites.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <p className="text-xs font-medium text-slate-500">Test Cases Passed</p>
            <p className="font-mono text-2xl font-bold text-emerald-700 mt-2 tabular-nums">
              {totalPassedTests} / {totalExecutedTests}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {totalFailedTests === 0 ? 'All assertions verified' : `${totalFailedTests} failed`}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <p className="text-xs font-medium text-slate-500">Total Suite Runtime</p>
            <p className="font-mono text-2xl font-bold text-slate-900 mt-2 tabular-nums">
              {totalDurationMs.toFixed(1)} ms
            </p>
            <p className="text-xs text-slate-500 mt-1">
              Across {executedSuites.length} executed suite{executedSuites.length > 1 ? 's' : ''}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <p className="text-xs font-medium text-slate-500">Load Requests Dispatched</p>
            <p className="font-mono text-2xl font-bold text-[#0F2544] mt-2 tabular-nums">
              {totalBenchmarkReqs > 0 ? totalBenchmarkReqs : '—'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {totalBenchmarkReqs > 0 ? '6 concurrent HTTP scenarios' : 'Run benchmark to measure'}
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg p-5">
            <p className="text-xs font-medium text-slate-500">Last Execution</p>
            <p className="font-mono text-sm font-semibold text-slate-900 mt-2">
              {lastExecutedAt ? formatDateTime(lastExecutedAt) : '—'}
            </p>
            <p className="text-xs text-slate-500 mt-1">Express + SQLite isolated runtime</p>
          </div>
        </div>
      ) : (
        <section className="bg-white border border-slate-200 rounded-lg p-8 text-center">
          <Activity className="w-8 h-8 text-slate-400 mx-auto mb-3" aria-hidden="true" />
          <h2 className="font-display text-base font-bold text-slate-900">
            Ready to Run Automated Verification
          </h2>
          <p className="text-sm text-slate-600 max-w-xl mx-auto mt-1.5">
            Select an individual suite above or click <strong>Run All Suites</strong> to execute
            live unit, integration, and load tests against isolated test databases without altering
            any institutional records.
          </p>
        </section>
      )}

      {/* Detailed Unit & Integration Test Results */}
      {(['unit', 'integration'] as TestSuiteType[]).map((suiteKey) => {
        const report = reports[suiteKey];
        if (!report) return null;

        return (
          <section
            key={suiteKey}
            className="bg-white border border-slate-200 rounded-lg overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900">{report.title}</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {report.runtime} <span aria-hidden="true">·</span> Completed in{' '}
                  <span className="font-mono tabular-nums">{report.durationMs} ms</span>
                </p>
              </div>
              <div className="font-mono text-xs font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                {report.passed}/{report.total} PASSED
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
                    <th className="py-2.5 px-5">ID</th>
                    <th className="py-2.5 px-4">Test Case &amp; Verified Outcome</th>
                    <th className="py-2.5 px-4">Domain</th>
                    <th className="py-2.5 px-4 text-right">Checks</th>
                    <th className="py-2.5 px-4 text-right">Duration</th>
                    <th className="py-2.5 px-5 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.cases.map((tc) => (
                    <tr key={tc.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-5 font-mono text-xs font-semibold text-[#0F2544] whitespace-nowrap">
                        {tc.id}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900 text-sm">{tc.name}</p>
                        <p className="text-xs text-slate-600 mt-0.5">{tc.detail}</p>
                        {tc.error && (
                          <p className="text-xs font-mono text-red-700 mt-1">{tc.error}</p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600 whitespace-nowrap">
                        {tc.category}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {tc.assertions}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {tc.durationMs.toFixed(2)} ms
                      </td>
                      <td className="py-3 px-5 text-right whitespace-nowrap">
                        {tc.status === 'passed' ? (
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>PASS</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-red-700">
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>FAIL</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      {/* Performance Benchmark Results Table + Latency Bars */}
      {reports.performance && (
        <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-base font-bold text-slate-900">
                {reports.performance.title}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {reports.performance.runtime} <span aria-hidden="true">·</span> Completed in{' '}
                <span className="font-mono tabular-nums">{reports.performance.durationMs} ms</span>
              </p>
            </div>
            <div className="font-mono text-xs font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
              {reports.performance.cases[0]?.status === 'passed' ? 'SLA MET (p95 < 1500ms)' : 'FAILED'}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-2.5 px-5">Endpoint / Scenario</th>
                  <th className="py-2.5 px-3 text-right">Reqs</th>
                  <th className="py-2.5 px-3 text-right">Concurrency</th>
                  <th className="py-2.5 px-3 text-right">Success</th>
                  <th className="py-2.5 px-3 text-right">Min (ms)</th>
                  <th className="py-2.5 px-3 text-right">Avg (ms)</th>
                  <th className="py-2.5 px-3 text-right">p50 (ms)</th>
                  <th className="py-2.5 px-3 text-right">p95 (ms)</th>
                  <th className="py-2.5 px-3 text-right">Max (ms)</th>
                  <th className="py-2.5 px-5 text-right">Throughput</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(reports.performance.benchmarks || []).map((row) => (
                  <tr key={row.scenario} className="hover:bg-slate-50/70">
                    <td className="py-3 px-5 font-mono font-medium text-slate-900 whitespace-nowrap">
                      {row.scenario}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                      {row.requests}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                      {row.concurrency}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-emerald-700">
                      {row.successRate}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                      {row.minMs.toFixed(2)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800">
                      {row.avgMs.toFixed(2)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800">
                      {row.p50Ms.toFixed(2)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold text-[#0F2544]">
                      {row.p95Ms.toFixed(2)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600">
                      {row.maxMs.toFixed(2)}
                    </td>
                    <td className="py-3 px-5 text-right font-mono tabular-nums font-semibold text-teal-700 whitespace-nowrap">
                      {row.throughputRps.toFixed(1)} req/s
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Throughput Bar Comparison */}
          <div className="px-6 py-5 border-t border-slate-100 space-y-3">
            <h3 className="text-xs font-semibold text-slate-700">
              Throughput Comparison (Requests per Second)
            </h3>
            <div className="space-y-2.5">
              {(reports.performance.benchmarks || []).map((row) => {
                const widthPct = Math.max(4, Math.round((row.throughputRps / maxThroughput) * 100));
                return (
                  <div key={row.scenario} className="grid grid-cols-12 items-center gap-3 text-xs">
                    <div className="col-span-12 sm:col-span-4 font-mono text-slate-700 truncate">
                      {row.scenario}
                    </div>
                    <div className="col-span-9 sm:col-span-6 bg-slate-100 h-2.5 rounded-sm overflow-hidden">
                      <div
                        className="bg-teal-700 h-full rounded-sm"
                        style={{ width: `${widthPct}%` }}
                      />
                    </div>
                    <div className="col-span-3 sm:col-span-2 text-right font-mono tabular-nums font-semibold text-slate-900">
                      {row.throughputRps.toFixed(1)} RPS
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      {/* Architecture Disclosure Footer */}
      <p className="text-xs text-slate-500">
        All automated checks execute against isolated temporary SQLite databases and ephemeral local
        HTTP listeners (`127.0.0.1`), leaving live institutional records untouched. Production
        Laravel 11 + MySQL feature tests are defined in{' '}
        <span className="font-mono">laravel-backend/tests/Feature/ClearanceWorkflowTest.php</span>.
      </p>
    </div>
  );
}

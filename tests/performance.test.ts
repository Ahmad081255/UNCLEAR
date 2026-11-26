import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { after, before, describe, it } from 'node:test';
import { createApiApp } from '../server.ts';
import type { AppDatabase } from '../server/db.ts';

let server: http.Server;
let dbRef: AppDatabase | null = null;
let baseUrl = '';
let tempDir = '';
const DEMO_PW = 'PerfBenchmark@2026';

interface BenchmarkMetrics {
  scenario: string;
  requests: number;
  concurrency: number;
  successRate: string;
  minMs: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
  throughputRps: number;
}

function computeStats(
  scenario: string,
  durations: number[],
  successCount: number,
  totalWallMs: number,
  concurrency: number
): BenchmarkMetrics {
  const sorted = [...durations].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p50Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.5));
  const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));

  return {
    scenario,
    requests: durations.length,
    concurrency,
    successRate: `${((successCount / durations.length) * 100).toFixed(1)}%`,
    minMs: Number(sorted[0].toFixed(2)),
    avgMs: Number((sum / sorted.length).toFixed(2)),
    p50Ms: Number(sorted[p50Idx].toFixed(2)),
    p95Ms: Number(sorted[p95Idx].toFixed(2)),
    maxMs: Number(sorted[sorted.length - 1].toFixed(2)),
    throughputRps: Number(((durations.length / totalWallMs) * 1000).toFixed(1)),
  };
}

async function runConcurrentBatch(
  totalRequests: number,
  concurrency: number,
  fn: (index: number) => Promise<boolean>
) {
  const durations: number[] = [];
  let success = 0;
  let cursor = 0;
  const wallStart = performance.now();

  async function worker() {
    while (cursor < totalRequests) {
      const idx = cursor++;
      const t0 = performance.now();
      const ok = await fn(idx);
      durations.push(performance.now() - t0);
      if (ok) success++;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const totalWallMs = performance.now() - wallStart;
  return { durations, success, totalWallMs };
}

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uniclear-perf-'));
  const dbPath = path.join(tempDir, 'perf.db');
  const uploadDir = path.join(tempDir, 'uploads');
  const { app, db } = await createApiApp({
    dbPath,
    uploadDir,
    includeDemoData: true,
    demoPassword: DEMO_PW,
  });
  dbRef = db;

  await new Promise<void>((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        baseUrl = `http://127.0.0.1:${addr.port}`;
      }
      resolve();
    });
  });
});

after(async () => {
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  if (dbRef) {
    await dbRef.close();
  }
  if (tempDir && fs.existsSync(tempDir)) {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

describe('Performance & Load Benchmarks — REST API Latency & Throughput', () => {
  const results: BenchmarkMetrics[] = [];

  it('PT-01: Benchmarks metadata, authentication, student reads, staff search, write transactions, and admin reports', async () => {
    // 1. Metadata Endpoint (Read, 100 requests @ concurrency 20)
    const metaRun = await runConcurrentBatch(100, 20, async () => {
      const res = await fetch(`${baseUrl}/api/meta`);
      await res.arrayBuffer();
      return res.status === 200;
    });
    results.push(computeStats('GET /api/meta (Public Config)', metaRun.durations, metaRun.success, metaRun.totalWallMs, 20));

    // 2. Authentication (scrypt verification, 20 requests @ concurrency 5)
    let studentToken = '';
    const loginRun = await runConcurrentBatch(20, 5, async () => {
      const res = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'abubakar.yusuf@miva.edu.ng', password: DEMO_PW }),
      });
      const json = (await res.json()) as { token?: string };
      if (res.status === 200 && json.token) {
        studentToken = json.token;
        return true;
      }
      return false;
    });
    results.push(computeStats('POST /api/auth/login (scrypt)', loginRun.durations, loginRun.success, loginRun.totalWallMs, 5));

    // 3. Student Dashboard Requests Fetch (60 requests @ concurrency 15)
    const stuReadRun = await runConcurrentBatch(60, 15, async () => {
      const res = await fetch(`${baseUrl}/api/student/clearance-requests`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      });
      await res.arrayBuffer();
      return res.status === 200;
    });
    results.push(
      computeStats('GET /api/student/clearance-requests', stuReadRun.durations, stuReadRun.success, stuReadRun.totalWallMs, 15)
    );

    // 4. Staff Queue Search & Filter (60 requests @ concurrency 15)
    const staffLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'bursary.officer@miva.edu.ng', password: DEMO_PW }),
    });
    const staffToken = ((await staffLoginRes.json()) as { token: string }).token;

    const staffSearchRun = await runConcurrentBatch(60, 15, async () => {
      const res = await fetch(`${baseUrl}/api/staff/requests?decision=all&q=2023`, {
        headers: { Authorization: `Bearer ${staffToken}` },
      });
      await res.arrayBuffer();
      return res.status === 200;
    });
    results.push(
      computeStats('GET /api/staff/requests?q=2023', staffSearchRun.durations, staffSearchRun.success, staffSearchRun.totalWallMs, 15)
    );

    // 5. Concurrent Transactional Clearance Submissions (20 unique students)
    const metaJson = (await (await fetch(`${baseUrl}/api/meta`)).json()) as {
      academic_departments: Array<{ department_id: number }>;
    };
    const deptId = metaJson.academic_departments[0].department_id;
    const sessionsJson = (await (
      await fetch(`${baseUrl}/api/sessions/active`, {
        headers: { Authorization: `Bearer ${studentToken}` },
      })
    ).json()) as { sessions: Array<{ session_id: number }> };
    const sessionId = sessionsJson.sessions[0].session_id;

    const studentTokens: string[] = [];
    for (let i = 0; i < 20; i++) {
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: `Perf Student ${i}`,
          email: `perf.student.${i}@miva.edu.ng`,
          password: 'PerfPassword123!',
          password_confirmation: 'PerfPassword123!',
          matric_number: `2026/PERF/${String(i).padStart(4, '0')}`,
          department_id: deptId,
          faculty: 'School of Computing',
          programme: 'B.Sc. Software Engineering',
          level: '400 Level',
        }),
      });
      const regData = (await regRes.json()) as { token: string };
      studentTokens.push(regData.token);
    }

    const writeRun = await runConcurrentBatch(20, 5, async (idx) => {
      const res = await fetch(`${baseUrl}/api/student/clearance-requests`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${studentTokens[idx]}`,
        },
        body: JSON.stringify({
          session_id: sessionId,
          clearance_type: 'Graduation Clearance',
          justification: 'Performance benchmark multi-unit clearance submission.',
          declaration_accepted: true,
        }),
      });
      await res.arrayBuffer();
      return res.status === 201;
    });
    results.push(
      computeStats('POST /api/student/clearance-requests', writeRun.durations, writeRun.success, writeRun.totalWallMs, 5)
    );

    // 6. Admin Analytics & CSV Export (30 requests @ concurrency 10)
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@miva.edu.ng', password: DEMO_PW }),
    });
    const adminToken = ((await adminLoginRes.json()) as { token: string }).token;

    const adminReportRun = await runConcurrentBatch(30, 10, async () => {
      const res = await fetch(`${baseUrl}/api/admin/reports/summary`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      await res.arrayBuffer();
      return res.status === 200;
    });
    results.push(
      computeStats('GET /api/admin/reports/summary', adminReportRun.durations, adminReportRun.success, adminReportRun.totalWallMs, 10)
    );

    console.log('\n=== PERFORMANCE BENCHMARK SUMMARY (Express + SQLite Preview API) ===');
    console.table(results);

    for (const metric of results) {
      assert.equal(metric.successRate, '100.0%', `${metric.scenario} must have 100% success rate`);
      assert.ok(metric.p95Ms < 1500, `${metric.scenario} p95 latency (${metric.p95Ms}ms) exceeded 1500ms`);
    }
  });
});

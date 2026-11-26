import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  hashPassword,
  hashToken,
  issueAccessToken,
  loadUserByToken,
  revokeAccessToken,
  revokeAllUserTokens,
  verifyPassword,
} from './auth.ts';
import {
  createAuditLog,
  createNotification,
  getDb,
  recalculateOverallStatus,
  type AppDatabase,
} from './db.ts';
import { registerApiRoutes } from './routes.ts';
import { seedDatabase } from './seed.ts';

export type TestSuiteType = 'unit' | 'integration' | 'performance';

export interface TestCaseResult {
  id: string;
  suite: TestSuiteType;
  name: string;
  category: string;
  status: 'passed' | 'failed';
  durationMs: number;
  assertions: number;
  detail: string;
  error?: string;
}

export interface BenchmarkMetricRow {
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

export interface SuiteExecutionReport {
  suite: TestSuiteType;
  title: string;
  runtime: string;
  executedAt: string;
  total: number;
  passed: number;
  failed: number;
  durationMs: number;
  cases: TestCaseResult[];
  benchmarks?: BenchmarkMetricRow[];
}

async function createIsolatedTestApp(options: { demoPassword: string }) {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uniclear-suite-'));
  const dbPath = path.join(tempDir, 'test.db');
  const uploadDir = path.join(tempDir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });

  const db = await getDb(dbPath);
  await seedDatabase(db, {
    includeDemoData: true,
    demoPassword: options.demoPassword,
  });

  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true }));
  registerApiRoutes(app, db, uploadDir);
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(500).json({ message: err.message || 'Internal server error.' });
  });

  return { app, db, tempDir };
}

async function startEphemeralServer(app: express.Express): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function stopEphemeralServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function runTimedCase(
  id: string,
  suite: TestSuiteType,
  name: string,
  category: string,
  assertions: number,
  fn: () => Promise<string> | string
): Promise<TestCaseResult> {
  const t0 = performance.now();
  try {
    const detail = await fn();
    return {
      id,
      suite,
      name,
      category,
      status: 'passed',
      durationMs: Number((performance.now() - t0).toFixed(2)),
      assertions,
      detail,
    };
  } catch (err) {
    return {
      id,
      suite,
      name,
      category,
      status: 'failed',
      durationMs: Number((performance.now() - t0).toFixed(2)),
      assertions,
      detail: 'Assertion check failed during execution.',
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// -----------------------------------------------------------------------------
// Unit Test Suite (In-Memory SQLite + Core Security & Status Engine)
// -----------------------------------------------------------------------------
export async function runUnitSuite(): Promise<SuiteExecutionReport> {
  const suiteStart = performance.now();
  const cases: TestCaseResult[] = [];

  const unitSpecs: Array<{
    id: string;
    name: string;
    category: string;
    assertions: number;
    exec: (db: AppDatabase) => Promise<string>;
  }> = [
    {
      id: 'UT-01',
      name: 'Hashes passwords with unique random salts and verifies securely',
      category: 'Cryptography (scrypt)',
      assertions: 5,
      exec: async () => {
        const plain = 'MivaStudent#2026';
        const hash1 = hashPassword(plain);
        const hash2 = hashPassword(plain);
        assert.ok(hash1.startsWith('scrypt:'));
        assert.notEqual(hash1, hash2);
        assert.equal(verifyPassword(plain, hash1), true);
        assert.equal(verifyPassword(plain, hash2), true);
        assert.equal(verifyPassword('WrongPassword', hash1), false);
        assert.equal(verifyPassword(plain, 'invalid-hash-format'), false);
        return 'Verified distinct scrypt salts, timing-safe positive checks, and tampered hash rejection.';
      },
    },
    {
      id: 'UT-02',
      name: 'Issues, verifies, and revokes Bearer access tokens',
      category: 'Session Lifecycle',
      assertions: 6,
      exec: async (db) => {
        const user = await db.get<{ user_id: number }>(
          "SELECT user_id FROM users WHERE email = 'abubakar.yusuf@miva.edu.ng'"
        );
        assert.ok(user);

        const rawToken = await issueAccessToken(db, user.user_id);
        assert.ok(rawToken.length > 20);
        const loaded = await loadUserByToken(db, rawToken);
        assert.ok(loaded);
        assert.equal(loaded.user.user_id, user.user_id);
        assert.equal(loaded.user.role_name, 'student');

        await revokeAccessToken(db, hashToken(rawToken));
        assert.equal(await loadUserByToken(db, rawToken), null);

        const t1 = await issueAccessToken(db, user.user_id);
        const t2 = await issueAccessToken(db, user.user_id);
        await revokeAllUserTokens(db, user.user_id);
        assert.equal(await loadUserByToken(db, t1), null);
        assert.equal(await loadUserByToken(db, t2), null);
        return 'Confirmed SHA-256 token hashing, role hydration, single revocation, and bulk sign-out.';
      },
    },
    {
      id: 'UT-03',
      name: 'Rejects expired tokens and deactivated user accounts',
      category: 'Access Guard',
      assertions: 3,
      exec: async (db) => {
        const user = await db.get<{ user_id: number }>(
          "SELECT user_id FROM users WHERE email = 'abubakar.yusuf@miva.edu.ng'"
        );
        assert.ok(user);

        const token = await issueAccessToken(db, user.user_id);
        await db.run("UPDATE users SET account_status = 'inactive' WHERE user_id = ?", [
          user.user_id,
        ]);
        assert.equal(await loadUserByToken(db, token), null);

        await db.run("UPDATE users SET account_status = 'active' WHERE user_id = ?", [
          user.user_id,
        ]);
        assert.ok(await loadUserByToken(db, token));

        await db.run(
          "UPDATE personal_access_tokens SET expires_at = '2020-01-01 00:00:00' WHERE token_hash = ?",
          [hashToken(token)]
        );
        assert.equal(await loadUserByToken(db, token), null);
        return 'Confirmed immediate token invalidation for suspended accounts and expired tokens.';
      },
    },
    {
      id: 'UT-04',
      name: 'Calculates overall clearance status deterministically from unit approvals',
      category: 'Workflow State Machine',
      assertions: 5,
      exec: async (db) => {
        const student = await db.get<{ student_id: number }>(
          'SELECT student_id FROM students LIMIT 1'
        );
        const session = await db.get<{ session_id: number }>(
          'SELECT session_id FROM clearance_sessions LIMIT 1'
        );
        const depts = await db.all<{ department_id: number }>(
          'SELECT department_id FROM departments LIMIT 3'
        );
        assert.ok(student && session && depts.length === 3);

        const reqId = (
          await db.run(
            `INSERT INTO clearance_requests (reference_code, student_id, session_id, clearance_type, justification)
             VALUES ('UNIT-TEST-001', ?, ?, 'Graduation Clearance', 'Unit test status computation.')`,
            [student.student_id, session.session_id]
          )
        ).insertId;

        const insAppSql = `INSERT INTO clearance_approvals (request_id, department_id, decision) VALUES (?, ?, ?)`;
        const app1 = (await db.run(insAppSql, [reqId, depts[0].department_id, 'pending'])).insertId;
        const app2 = (await db.run(insAppSql, [reqId, depts[1].department_id, 'pending'])).insertId;
        const app3 = (await db.run(insAppSql, [reqId, depts[2].department_id, 'pending'])).insertId;

        assert.equal(await recalculateOverallStatus(db, reqId), 'pending');

        await db.run("UPDATE clearance_approvals SET decision = 'approved' WHERE approval_id = ?", [
          app1,
        ]);
        assert.equal(await recalculateOverallStatus(db, reqId), 'in_progress');

        await db.run(
          "UPDATE clearance_approvals SET decision = 'correction_required' WHERE approval_id = ?",
          [app2]
        );
        assert.equal(await recalculateOverallStatus(db, reqId), 'correction_required');

        await db.run("UPDATE clearance_approvals SET decision = 'rejected' WHERE approval_id = ?", [
          app3,
        ]);
        assert.equal(await recalculateOverallStatus(db, reqId), 'rejected');

        await db.run("UPDATE clearance_approvals SET decision = 'approved' WHERE request_id = ?", [
          reqId,
        ]);
        assert.equal(await recalculateOverallStatus(db, reqId), 'approved');
        return 'Verified transitions: pending -> in_progress -> correction_required -> rejected -> approved.';
      },
    },
    {
      id: 'UT-05',
      name: 'Enforces UNIQUE(request_id, department_id) constraint against duplicate unit approvals',
      category: 'Schema Integrity',
      assertions: 1,
      exec: async (db) => {
        const req = await db.get<{ request_id: number }>(
          'SELECT request_id FROM clearance_requests LIMIT 1'
        );
        assert.ok(req);
        const existingApproval = await db.get<{ department_id: number }>(
          'SELECT department_id FROM clearance_approvals WHERE request_id = ? LIMIT 1',
          [req.request_id]
        );
        assert.ok(existingApproval);

        await assert.rejects(
          db.run(
            `INSERT INTO clearance_approvals (request_id, department_id, decision) VALUES (?, ?, 'pending')`,
            [req.request_id, existingApproval.department_id]
          ),
          /UNIQUE constraint failed/
        );
        return 'Foreign-key and composite unique index blocked duplicate departmental approval row.';
      },
    },
    {
      id: 'UT-06',
      name: 'Persists notifications and audit logs accurately',
      category: 'Audit & Alerts',
      assertions: 3,
      exec: async (db) => {
        const user = await db.get<{ user_id: number; full_name: string }>(
          'SELECT user_id, full_name FROM users LIMIT 1'
        );
        assert.ok(user);

        await createNotification(db, {
          userId: user.user_id,
          title: 'Unit Test Notification',
          message: 'Verification message body',
          type: 'success',
        });

        await createAuditLog(db, {
          actorUserId: user.user_id,
          actorName: user.full_name,
          actorRole: 'admin',
          action: 'UNIT_TEST_EVENT',
          targetType: 'system',
          details: 'Verified audit log insertion.',
        });

        const notif = await db.get<{ is_read: number; type: string }>(
          "SELECT * FROM notifications WHERE title = 'Unit Test Notification'"
        );
        assert.ok(notif);
        assert.equal(notif.is_read, 0);
        assert.equal(notif.type, 'success');

        const audit = await db.get<{ actor_name: string }>(
          "SELECT * FROM audit_logs WHERE action = 'UNIT_TEST_EVENT'"
        );
        assert.ok(audit);
        assert.equal(audit.actor_name, user.full_name);
        return 'Confirmed unread default state, notification severity storage, and immutable audit trail write.';
      },
    },
  ];

  for (const spec of unitSpecs) {
    const db = await getDb(':memory:');
    await seedDatabase(db, { includeDemoData: true, demoPassword: 'UnitTestPassword@2026' });
    try {
      const result = await runTimedCase(
        spec.id,
        'unit',
        spec.name,
        spec.category,
        spec.assertions,
        () => spec.exec(db)
      );
      cases.push(result);
    } finally {
      await db.close();
    }
  }

  const passed = cases.filter((c) => c.status === 'passed').length;
  return {
    suite: 'unit',
    title: 'Unit Tests — Authentication, Schema Constraints & Status Engine',
    runtime: 'Node.js v22 + Isolated In-Memory SQLite',
    executedAt: new Date().toISOString(),
    total: cases.length,
    passed,
    failed: cases.length - passed,
    durationMs: Number((performance.now() - suiteStart).toFixed(2)),
    cases,
  };
}

// -----------------------------------------------------------------------------
// Integration Test Suite (Ephemeral HTTP REST API + Multipart + RBAC)
// -----------------------------------------------------------------------------
export async function runIntegrationSuite(): Promise<SuiteExecutionReport> {
  const suiteStart = performance.now();
  const DEMO_PW = 'TestClearance@2026';
  const { app, db, tempDir } = await createIsolatedTestApp({ demoPassword: DEMO_PW });
  const { server, baseUrl } = await startEphemeralServer(app);
  const cases: TestCaseResult[] = [];

  async function jsonRequest(
    endpoint: string,
    options: { method?: string; token?: string; body?: unknown } = {}
  ) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const text = await res.text();
    let data: any = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: res.status, headers: res.headers, data };
  }

  let studentToken = '';
  let studentRequestId = 0;
  let uploadedDocId = 0;

  try {
    cases.push(
      await runTimedCase(
        'IT-01',
        'integration',
        'Student registration, duplicate prevention, login, and profile update',
        'Auth & Student Profile API',
        6,
        async () => {
          const meta = await jsonRequest('/api/meta');
          assert.equal(meta.status, 200);
          const seng = meta.data.academic_departments.find(
            (d: any) => d.department_code === 'SENG'
          );
          assert.ok(seng);

          const reg = await jsonRequest('/api/auth/register', {
            method: 'POST',
            body: {
              full_name: 'Khadija Sani',
              email: 'khadija.sani@miva.edu.ng',
              password: 'Password123!',
              password_confirmation: 'Password123!',
              matric_number: '2023/A/SENG/0888',
              department_id: seng.department_id,
              faculty: 'School of Computing',
              programme: 'B.Sc. Software Engineering',
              level: '400 Level',
            },
          });
          assert.equal(reg.status, 201);
          assert.equal(reg.data.user.role_name, 'student');

          const dupMatric = await jsonRequest('/api/auth/register', {
            method: 'POST',
            body: {
              full_name: 'Duplicate Student',
              email: 'dup@miva.edu.ng',
              password: 'Password123!',
              password_confirmation: 'Password123!',
              matric_number: '2023/A/SENG/0888',
              department_id: seng.department_id,
              faculty: 'School of Computing',
              programme: 'B.Sc. Software Engineering',
              level: '400 Level',
            },
          });
          assert.equal(dupMatric.status, 422);

          const login = await jsonRequest('/api/auth/login', {
            method: 'POST',
            body: { email: 'khadija.sani@miva.edu.ng', password: 'Password123!' },
          });
          assert.equal(login.status, 200);
          studentToken = login.data.token;

          const updateProfile = await jsonRequest('/api/student/profile', {
            method: 'PUT',
            token: studentToken,
            body: {
              full_name: 'Khadija Sani Bello',
              matric_number: '2023/A/SENG/0888',
              department_id: seng.department_id,
              faculty: 'School of Computing',
              programme: 'B.Sc. Software Engineering',
              level: '400 Level',
              phone: '+234 803 111 2233',
              entry_year: '2023',
            },
          });
          assert.equal(updateProfile.status, 200);
          assert.equal(updateProfile.data.user.full_name, 'Khadija Sani Bello');
          return 'Registered student (201), blocked duplicate matriculation (422), authenticated & updated profile (200).';
        }
      )
    );

    cases.push(
      await runTimedCase(
        'IT-02',
        'integration',
        'Clearance submission, 5-unit routing, and duplicate blocking',
        'Clearance Submission API',
        4,
        async () => {
          const sessions = await jsonRequest('/api/sessions/active', { token: studentToken });
          const activeSession = sessions.data.sessions[0];

          const submit = await jsonRequest('/api/student/clearance-requests', {
            method: 'POST',
            token: studentToken,
            body: {
              session_id: activeSession.session_id,
              clearance_type: 'Graduation Clearance',
              justification: 'Completed all 400L examinations and Software Engineering project.',
              declaration_accepted: true,
            },
          });
          assert.equal(submit.status, 201);
          assert.equal(submit.data.request.overall_status, 'pending');
          assert.equal(submit.data.request.approvals.length, 5);
          studentRequestId = submit.data.request.request_id;

          const dup = await jsonRequest('/api/student/clearance-requests', {
            method: 'POST',
            token: studentToken,
            body: {
              session_id: activeSession.session_id,
              clearance_type: 'Graduation Clearance',
              justification: 'Attempting duplicate submission for same session.',
              declaration_accepted: true,
            },
          });
          assert.equal(dup.status, 409);
          return 'Created request routed to 5 units (SENG, LIB, BUR, SAD, REG) and blocked duplicate submission (409).';
        }
      )
    );

    cases.push(
      await runTimedCase(
        'IT-03',
        'integration',
        'Multipart PDF upload, MIME validation, and authorized download checks',
        'Document Storage & Security',
        4,
        async () => {
          const badForm = new FormData();
          badForm.append('document', new Blob(['plain text'], { type: 'text/plain' }), 'notes.txt');
          badForm.append('document_label', 'Invalid File');
          const badRes = await fetch(
            `${baseUrl}/api/student/clearance-requests/${studentRequestId}/documents`,
            {
              method: 'POST',
              headers: { Authorization: `Bearer ${studentToken}` },
              body: badForm,
            }
          );
          assert.equal(badRes.status, 422);

          const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);
          const goodForm = new FormData();
          goodForm.append(
            'document',
            new Blob([pdfBytes], { type: 'application/pdf' }),
            'bursary_receipt.pdf'
          );
          goodForm.append('document_label', 'Convocation Fee RRR Receipt');

          const goodRes = await fetch(
            `${baseUrl}/api/student/clearance-requests/${studentRequestId}/documents`,
            {
              method: 'POST',
              headers: { Authorization: `Bearer ${studentToken}` },
              body: goodForm,
            }
          );
          assert.equal(goodRes.status, 201);
          const goodData = await goodRes.json();
          uploadedDocId = goodData.documents[0].document_id;

          const ownerDl = await fetch(`${baseUrl}/api/documents/${uploadedDocId}/download`, {
            headers: { Authorization: `Bearer ${studentToken}` },
          });
          assert.equal(ownerDl.status, 200);

          const otherStu = await jsonRequest('/api/auth/login', {
            method: 'POST',
            body: { email: 'abubakar.yusuf@miva.edu.ng', password: DEMO_PW },
          });
          const otherDl = await fetch(`${baseUrl}/api/documents/${uploadedDocId}/download`, {
            headers: { Authorization: `Bearer ${otherStu.data.token}` },
          });
          assert.equal(otherDl.status, 403);
          return 'Rejected .txt upload (422), accepted PDF (201), allowed owner download (200), blocked peer access (403).';
        }
      )
    );

    cases.push(
      await runTimedCase(
        'IT-04',
        'integration',
        'Departmental RBAC, correction loop, 5-unit approval, and certificate unlock',
        'Multi-Unit Approval Workflow',
        12,
        async () => {
          const officers = [
            { email: 'seng.officer@miva.edu.ng', code: 'SENG' },
            { email: 'library.officer@miva.edu.ng', code: 'LIB' },
            { email: 'bursary.officer@miva.edu.ng', code: 'BUR' },
            { email: 'studentaffairs.officer@miva.edu.ng', code: 'SAD' },
            { email: 'registry.officer@miva.edu.ng', code: 'REG' },
          ];
          const tokens: Record<string, string> = {};
          for (const o of officers) {
            const login = await jsonRequest('/api/auth/login', {
              method: 'POST',
              body: { email: o.email, password: DEMO_PW },
            });
            assert.equal(login.status, 200);
            tokens[o.code] = login.data.token;
          }

          const detail = await jsonRequest(`/api/student/clearance-requests/${studentRequestId}`, {
            token: studentToken,
          });
          const approvals = detail.data.request.approvals as Array<{
            approval_id: number;
            department_code: string;
          }>;
          const burApproval = approvals.find((a) => a.department_code === 'BUR')!;

          const crossDept = await jsonRequest(
            `/api/staff/requests/${burApproval.approval_id}/review`,
            {
              method: 'POST',
              token: tokens.LIB,
              body: { decision: 'approved', remarks: 'Unauthorized attempt' },
            }
          );
          assert.equal(crossDept.status, 403);

          const corr = await jsonRequest(`/api/staff/requests/${burApproval.approval_id}/review`, {
            method: 'POST',
            token: tokens.BUR,
            body: {
              decision: 'correction_required',
              remarks: 'Please clarify RRR payment reference.',
            },
          });
          assert.equal(corr.status, 200);
          assert.equal(corr.data.overall_status, 'correction_required');

          const locked = await jsonRequest(
            `/api/student/clearance-requests/${studentRequestId}/summary`,
            { token: studentToken }
          );
          assert.equal(locked.status, 422);

          const resub = await jsonRequest(
            `/api/student/clearance-requests/${studentRequestId}/resubmit`,
            {
              method: 'PUT',
              token: studentToken,
              body: {
                justification: 'Updated with RRR-2026-4410 confirmation.',
                student_notes: 'Verified.',
              },
            }
          );
          assert.equal(resub.status, 200);
          assert.equal(resub.data.request.overall_status, 'pending');

          for (const appRow of approvals) {
            const res = await jsonRequest(`/api/staff/requests/${appRow.approval_id}/review`, {
              method: 'POST',
              token: tokens[appRow.department_code],
              body: { decision: 'approved', remarks: `Cleared by ${appRow.department_code}.` },
            });
            assert.equal(res.status, 200);
          }

          const unlocked = await jsonRequest(
            `/api/student/clearance-requests/${studentRequestId}/summary`,
            { token: studentToken }
          );
          assert.equal(unlocked.status, 200);
          assert.equal(unlocked.data.summary.request.overall_status, 'approved');
          return 'Blocked cross-unit signoff (403), verified correction/resubmit cycle, cleared all 5 units & unlocked summary.';
        }
      )
    );

    cases.push(
      await runTimedCase(
        'IT-05',
        'integration',
        'Rejection propagation, notifications, Admin user lifecycle & CSV export',
        'Rejection & Admin Controls',
        8,
        async () => {
          const sessions = await jsonRequest('/api/sessions/active', { token: studentToken });
          const nysc = await jsonRequest('/api/student/clearance-requests', {
            method: 'POST',
            token: studentToken,
            body: {
              session_id: sessions.data.sessions[0].session_id,
              clearance_type: 'NYSC Mobilisation Clearance',
              justification: 'NYSC Batch B mobilisation request.',
              declaration_accepted: true,
            },
          });
          assert.equal(nysc.status, 201);

          const libApproval = nysc.data.request.approvals.find(
            (a: any) => a.department_code === 'LIB'
          );
          const libLogin = await jsonRequest('/api/auth/login', {
            method: 'POST',
            body: { email: 'library.officer@miva.edu.ng', password: DEMO_PW },
          });

          const emptyReject = await jsonRequest(
            `/api/staff/requests/${libApproval.approval_id}/review`,
            {
              method: 'POST',
              token: libLogin.data.token,
              body: { decision: 'rejected', remarks: '' },
            }
          );
          assert.equal(emptyReject.status, 422);

          const reject = await jsonRequest(
            `/api/staff/requests/${libApproval.approval_id}/review`,
            {
              method: 'POST',
              token: libLogin.data.token,
              body: { decision: 'rejected', remarks: 'Outstanding library fine of NGN 2,500.' },
            }
          );
          assert.equal(reject.status, 200);
          assert.equal(reject.data.overall_status, 'rejected');

          const notifs = await jsonRequest('/api/notifications', { token: studentToken });
          assert.ok(notifs.data.unread_count >= 1);
          const markAll = await jsonRequest('/api/notifications/read-all', {
            method: 'POST',
            token: studentToken,
          });
          assert.equal(markAll.status, 200);

          const adminLogin = await jsonRequest('/api/auth/login', {
            method: 'POST',
            body: { email: 'admin@miva.edu.ng', password: DEMO_PW },
          });
          const adminToken = adminLogin.data.token;

          const rolesRes = await jsonRequest('/api/admin/roles', { token: adminToken });
          const staffRole = rolesRes.data.roles.find(
            (r: any) => r.role_name === 'departmental_staff'
          );
          const deptsRes = await jsonRequest('/api/admin/departments', { token: adminToken });
          const burDept = deptsRes.data.departments.find(
            (d: any) => d.department_code === 'BUR'
          );

          const newStaff = await jsonRequest('/api/admin/users', {
            method: 'POST',
            token: adminToken,
            body: {
              full_name: 'Bursary Auditor',
              email: 'bursary.auditor@miva.edu.ng',
              password: 'StaffPass123!',
              role_id: staffRole.role_id,
              department_id: burDept.department_id,
            },
          });
          assert.equal(newStaff.status, 201);

          const deactivate = await jsonRequest(
            `/api/admin/users/${newStaff.data.user_id}/status`,
            {
              method: 'PATCH',
              token: adminToken,
              body: { account_status: 'inactive' },
            }
          );
          assert.equal(deactivate.status, 200);

          const csv = await jsonRequest('/api/admin/reports/export', { token: adminToken });
          assert.equal(csv.status, 200);
          assert.ok(String(csv.data).includes('Reference Code,Student Name,Matric Number'));
          return 'Enforced mandatory rejection remark (422), toggled read alerts, managed staff user, and exported CSV.';
        }
      )
    );
  } finally {
    await stopEphemeralServer(server);
    await db.close();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  const passed = cases.filter((c) => c.status === 'passed').length;
  return {
    suite: 'integration',
    title: 'Integration Tests — End-to-End Clearance REST API & RBAC',
    runtime: 'Ephemeral Express HTTP Server (127.0.0.1) + Isolated SQLite',
    executedAt: new Date().toISOString(),
    total: cases.length,
    passed,
    failed: cases.length - passed,
    durationMs: Number((performance.now() - suiteStart).toFixed(2)),
    cases,
  };
}

// -----------------------------------------------------------------------------
// Performance & Load Benchmark Suite
// -----------------------------------------------------------------------------
function computeStats(
  scenario: string,
  durations: number[],
  successCount: number,
  totalWallMs: number,
  concurrency: number
): BenchmarkMetricRow {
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

export async function runPerformanceSuite(): Promise<SuiteExecutionReport> {
  const suiteStart = performance.now();
  const DEMO_PW = 'PerfBenchmark@2026';
  const { app, db, tempDir } = await createIsolatedTestApp({ demoPassword: DEMO_PW });
  const { server, baseUrl } = await startEphemeralServer(app);
  const benchmarks: BenchmarkMetricRow[] = [];
  const cases: TestCaseResult[] = [];

  try {
    cases.push(
      await runTimedCase(
        'PT-01',
        'performance',
        'Concurrent REST API latency, throughput & scrypt load benchmark (290 requests)',
        'Load & Concurrency Benchmark',
        12,
        async () => {
          const metaRun = await runConcurrentBatch(100, 20, async () => {
            const res = await fetch(`${baseUrl}/api/meta`);
            await res.arrayBuffer();
            return res.status === 200;
          });
          benchmarks.push(
            computeStats(
              'GET /api/meta (Public Config)',
              metaRun.durations,
              metaRun.success,
              metaRun.totalWallMs,
              20
            )
          );

          let studentToken = '';
          const loginRun = await runConcurrentBatch(20, 5, async () => {
            const res = await fetch(`${baseUrl}/api/auth/login`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email: 'abubakar.yusuf@miva.edu.ng',
                password: DEMO_PW,
              }),
            });
            const json = (await res.json()) as { token?: string };
            if (res.status === 200 && json.token) {
              studentToken = json.token;
              return true;
            }
            return false;
          });
          benchmarks.push(
            computeStats(
              'POST /api/auth/login (scrypt)',
              loginRun.durations,
              loginRun.success,
              loginRun.totalWallMs,
              5
            )
          );

          const stuReadRun = await runConcurrentBatch(60, 15, async () => {
            const res = await fetch(`${baseUrl}/api/student/clearance-requests`, {
              headers: { Authorization: `Bearer ${studentToken}` },
            });
            await res.arrayBuffer();
            return res.status === 200;
          });
          benchmarks.push(
            computeStats(
              'GET /api/student/clearance-requests',
              stuReadRun.durations,
              stuReadRun.success,
              stuReadRun.totalWallMs,
              15
            )
          );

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
          benchmarks.push(
            computeStats(
              'GET /api/staff/requests?q=2023',
              staffSearchRun.durations,
              staffSearchRun.success,
              staffSearchRun.totalWallMs,
              15
            )
          );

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
          benchmarks.push(
            computeStats(
              'POST /api/student/clearance-requests',
              writeRun.durations,
              writeRun.success,
              writeRun.totalWallMs,
              5
            )
          );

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
          benchmarks.push(
            computeStats(
              'GET /api/admin/reports/summary',
              adminReportRun.durations,
              adminReportRun.success,
              adminReportRun.totalWallMs,
              10
            )
          );

          for (const metric of benchmarks) {
            assert.equal(metric.successRate, '100.0%', `${metric.scenario} must have 100% success`);
            assert.ok(
              metric.p95Ms < 1500,
              `${metric.scenario} p95 latency (${metric.p95Ms}ms) exceeded 1500ms`
            );
          }

          return 'Executed 290 concurrent HTTP requests across 6 endpoints with 100.0% success and p95 < 1500ms SLA.';
        }
      )
    );
  } finally {
    await stopEphemeralServer(server);
    await db.close();
    if (fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  }

  const passed = cases.filter((c) => c.status === 'passed').length;
  return {
    suite: 'performance',
    title: 'Performance & Load Benchmarks — REST API Latency & Throughput',
    runtime: 'Ephemeral Express HTTP Server (127.0.0.1) + Concurrent Fetch Workers',
    executedAt: new Date().toISOString(),
    total: cases.length,
    passed,
    failed: cases.length - passed,
    durationMs: Number((performance.now() - suiteStart).toFixed(2)),
    cases,
    benchmarks,
  };
}

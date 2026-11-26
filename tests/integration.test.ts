import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApiApp } from '../server.ts';
import type { AppDatabase } from '../server/db.ts';
import { setMailerTestHook } from '../server/mailer.ts';

let server: http.Server;
let dbRef: AppDatabase | null = null;
let baseUrl = '';
let tempDir = '';
const DEMO_PW = 'TestClearance@2026';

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

before(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'uniclear-int-'));
  const dbPath = path.join(tempDir, 'integration.db');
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

describe('Integration Tests — End-to-End Clearance REST API & RBAC', () => {
  let studentToken = '';
  let studentRequestId = 0;
  let uploadedDocId = 0;

  it('IT-01: Student registration, duplicate prevention, login, and profile update', async () => {
    const meta = await jsonRequest('/api/meta');
    assert.equal(meta.status, 200);
    const seng = meta.data.academic_departments.find((d: any) => d.department_code === 'SENG');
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
  });

  it('IT-02: Clearance submission, multi-unit routing, and duplicate blocking', async () => {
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
  });

  it('IT-03: Multipart document upload, MIME validation, and authorized download checks', async () => {
    // Reject disallowed file type (.txt)
    const badForm = new FormData();
    badForm.append('document', new Blob(['plain text'], { type: 'text/plain' }), 'notes.txt');
    badForm.append('document_label', 'Invalid File');
    const badRes = await fetch(`${baseUrl}/api/student/clearance-requests/${studentRequestId}/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${studentToken}` },
      body: badForm,
    });
    assert.equal(badRes.status, 422);

    // Accept valid PDF upload
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]); // %PDF-1.4
    const goodForm = new FormData();
    goodForm.append('document', new Blob([pdfBytes], { type: 'application/pdf' }), 'bursary_receipt.pdf');
    goodForm.append('document_label', 'Convocation Fee RRR Receipt');

    const goodRes = await fetch(`${baseUrl}/api/student/clearance-requests/${studentRequestId}/documents`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${studentToken}` },
      body: goodForm,
    });
    assert.equal(goodRes.status, 201);
    const goodData = await goodRes.json();
    uploadedDocId = goodData.documents[0].document_id;

    // Owner student can download
    const ownerDl = await fetch(`${baseUrl}/api/documents/${uploadedDocId}/download`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    assert.equal(ownerDl.status, 200);

    // Unrelated student CANNOT download another student's document (403 Forbidden)
    const otherStu = await jsonRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'abubakar.yusuf@miva.edu.ng', password: DEMO_PW },
    });
    const otherDl = await fetch(`${baseUrl}/api/documents/${uploadedDocId}/download`, {
      headers: { Authorization: `Bearer ${otherStu.data.token}` },
    });
    assert.equal(otherDl.status, 403);
  });

  it('IT-04: Departmental RBAC, correction loop, full 5-unit approval, and certificate unlock', async () => {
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

    // Library staff cannot review Bursary's request
    const crossDept = await jsonRequest(`/api/staff/requests/${burApproval.approval_id}/review`, {
      method: 'POST',
      token: tokens.LIB,
      body: { decision: 'approved', remarks: 'Unauthorized attempt' },
    });
    assert.equal(crossDept.status, 403);

    // Bursary requests corrections
    const corr = await jsonRequest(`/api/staff/requests/${burApproval.approval_id}/review`, {
      method: 'POST',
      token: tokens.BUR,
      body: { decision: 'correction_required', remarks: 'Please clarify RRR payment reference.' },
    });
    assert.equal(corr.status, 200);
    assert.equal(corr.data.overall_status, 'correction_required');

    // Summary locked before full approval
    const locked = await jsonRequest(`/api/student/clearance-requests/${studentRequestId}/summary`, {
      token: studentToken,
    });
    assert.equal(locked.status, 422);

    // Student resubmits
    const resub = await jsonRequest(`/api/student/clearance-requests/${studentRequestId}/resubmit`, {
      method: 'PUT',
      token: studentToken,
      body: { justification: 'Updated with RRR-2026-4410 confirmation.', student_notes: 'Verified.' },
    });
    assert.equal(resub.status, 200);
    assert.equal(resub.data.request.overall_status, 'pending');

    // All 5 units approve
    for (const app of approvals) {
      const res = await jsonRequest(`/api/staff/requests/${app.approval_id}/review`, {
        method: 'POST',
        token: tokens[app.department_code],
        body: { decision: 'approved', remarks: `Cleared by ${app.department_code}.` },
      });
      assert.equal(res.status, 200);
    }

    const unlocked = await jsonRequest(`/api/student/clearance-requests/${studentRequestId}/summary`, {
      token: studentToken,
    });
    assert.equal(unlocked.status, 200);
    assert.equal(unlocked.data.summary.request.overall_status, 'approved');
  });

  it('IT-05: Rejection workflow, notification read-state, and Admin management + CSV export', async () => {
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

    const libApproval = nysc.data.request.approvals.find((a: any) => a.department_code === 'LIB');
    const libLogin = await jsonRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'library.officer@miva.edu.ng', password: DEMO_PW },
    });

    // Blank rejection fails (422)
    const emptyReject = await jsonRequest(`/api/staff/requests/${libApproval.approval_id}/review`, {
      method: 'POST',
      token: libLogin.data.token,
      body: { decision: 'rejected', remarks: '' },
    });
    assert.equal(emptyReject.status, 422);

    const reject = await jsonRequest(`/api/staff/requests/${libApproval.approval_id}/review`, {
      method: 'POST',
      token: libLogin.data.token,
      body: { decision: 'rejected', remarks: 'Outstanding library fine of NGN 2,500.' },
    });
    assert.equal(reject.status, 200);
    assert.equal(reject.data.overall_status, 'rejected');

    // Notifications generated and mark-all-read works
    const notifs = await jsonRequest('/api/notifications', { token: studentToken });
    assert.ok(notifs.data.unread_count >= 1);
    const markAll = await jsonRequest('/api/notifications/read-all', {
      method: 'POST',
      token: studentToken,
    });
    assert.equal(markAll.status, 200);

    // Admin management & CSV report export
    const adminLogin = await jsonRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@miva.edu.ng', password: DEMO_PW },
    });
    const adminToken = adminLogin.data.token;

    const rolesRes = await jsonRequest('/api/admin/roles', { token: adminToken });
    const staffRole = rolesRes.data.roles.find((r: any) => r.role_name === 'departmental_staff');
    const deptsRes = await jsonRequest('/api/admin/departments', { token: adminToken });
    const burDept = deptsRes.data.departments.find((d: any) => d.department_code === 'BUR');

    const sentEmails: Array<{ to: string; subject: string; text: string; html: string }> = [];
    setMailerTestHook((msg) => {
      sentEmails.push(msg);
    });

    let newStaff: { status: number; data: any };
    try {
      newStaff = await jsonRequest('/api/admin/users', {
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
      await new Promise((r) => setTimeout(r, 25));
    } finally {
      setMailerTestHook(null);
    }
    assert.equal(newStaff.status, 201);
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, 'bursary.auditor@miva.edu.ng');
    assert.ok(sentEmails[0].text.includes('StaffPass123!'));
    assert.ok(sentEmails[0].text.includes('change your password'));

    const staffLogin = await jsonRequest('/api/auth/login', {
      method: 'POST',
      body: { email: 'bursary.auditor@miva.edu.ng', password: 'StaffPass123!' },
    });
    assert.equal(staffLogin.status, 200);
    const staffNotifs = await jsonRequest('/api/notifications', {
      token: staffLogin.data.token,
    });
    assert.equal(staffNotifs.status, 200);
    assert.ok(
      staffNotifs.data.notifications.some((n: any) =>
        String(n.title).includes('Change Your Password')
      )
    );

    const deactivate = await jsonRequest(`/api/admin/users/${newStaff.data.user_id}/status`, {
      method: 'PATCH',
      token: adminToken,
      body: { account_status: 'inactive' },
    });
    assert.equal(deactivate.status, 200);

    const csv = await jsonRequest('/api/admin/reports/export', { token: adminToken });
    assert.equal(csv.status, 200);
    assert.ok(String(csv.data).includes('Reference Code,Student Name,Matric Number'));
  });
});

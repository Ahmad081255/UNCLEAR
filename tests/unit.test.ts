import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  hashPassword,
  hashToken,
  issueAccessToken,
  loadUserByToken,
  revokeAccessToken,
  revokeAllUserTokens,
  verifyPassword,
} from '../server/auth.ts';
import {
  createAuditLog,
  createNotification,
  getDb,
  recalculateOverallStatus,
  type AppDatabase,
} from '../server/db.ts';
import { sendClearanceEmail, setMailerTestHook } from '../server/mailer.ts';
import { seedDatabase } from '../server/seed.ts';

describe('Unit Tests — Authentication, Database Constraints & Status Engine', () => {
  let db: AppDatabase;

  beforeEach(async () => {
    db = await getDb(':memory:');
    await seedDatabase(db, { includeDemoData: true, demoPassword: 'UnitTestPassword@2026' });
  });

  afterEach(async () => {
    await db.close();
  });

  it('UT-01: Hashes passwords with unique random salts and verifies securely', () => {
    const plain = 'MivaStudent#2026';
    const hash1 = hashPassword(plain);
    const hash2 = hashPassword(plain);

    assert.ok(hash1.startsWith('scrypt:'));
    assert.notEqual(hash1, hash2, 'Salts must produce distinct hashes for identical passwords');
    assert.equal(verifyPassword(plain, hash1), true);
    assert.equal(verifyPassword(plain, hash2), true);
    assert.equal(verifyPassword('WrongPassword', hash1), false);
    assert.equal(verifyPassword(plain, 'invalid-hash-format'), false);
  });

  it('UT-02: Issues, verifies, and revokes Bearer access tokens', async () => {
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

    // Single token revocation
    await revokeAccessToken(db, hashToken(rawToken));
    assert.equal(await loadUserByToken(db, rawToken), null);

    // Revoke all tokens for user
    const t1 = await issueAccessToken(db, user.user_id);
    const t2 = await issueAccessToken(db, user.user_id);
    await revokeAllUserTokens(db, user.user_id);
    assert.equal(await loadUserByToken(db, t1), null);
    assert.equal(await loadUserByToken(db, t2), null);
  });

  it('UT-03: Rejects expired tokens and deactivated user accounts', async () => {
    const user = await db.get<{ user_id: number }>(
      "SELECT user_id FROM users WHERE email = 'abubakar.yusuf@miva.edu.ng'"
    );
    assert.ok(user);

    const token = await issueAccessToken(db, user.user_id);
    await db.run("UPDATE users SET account_status = 'inactive' WHERE user_id = ?", [user.user_id]);
    assert.equal(await loadUserByToken(db, token), null, 'Inactive user must not authenticate');

    await db.run("UPDATE users SET account_status = 'active' WHERE user_id = ?", [user.user_id]);
    assert.ok(await loadUserByToken(db, token), 'Reactivated user token works again');

    await db.run(
      "UPDATE personal_access_tokens SET expires_at = '2020-01-01 00:00:00' WHERE token_hash = ?",
      [hashToken(token)]
    );
    assert.equal(await loadUserByToken(db, token), null, 'Expired token must be rejected');
  });

  it('UT-04: Calculates overall clearance status deterministically from unit approvals', async () => {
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

    const insSql = `INSERT INTO clearance_approvals (request_id, department_id, decision) VALUES (?, ?, ?)`;
    const app1 = (await db.run(insSql, [reqId, depts[0].department_id, 'pending'])).insertId;
    const app2 = (await db.run(insSql, [reqId, depts[1].department_id, 'pending'])).insertId;
    const app3 = (await db.run(insSql, [reqId, depts[2].department_id, 'pending'])).insertId;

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
  });

  it('UT-05: Enforces UNIQUE(request_id, department_id) constraint against duplicate unit approvals', async () => {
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
  });

  it('UT-06: Persists notifications and audit logs accurately', async () => {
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
  });

  it('UT-07: Formats clearance email notifications with HTML escaping and dispatches via mailer hook', async () => {
    const captured: Array<{ to: string; subject: string; html: string; text: string }> = [];
    setMailerTestHook((msg) => {
      captured.push(msg);
    });

    try {
      const result = await sendClearanceEmail({
        toEmail: 'student@example.com',
        toName: 'Amina <script>alert(1)</script>',
        subject: '[MIVA] Correction Required (MIVA-CLR-001)',
        heading: 'Library Requested Corrections',
        bodyText: 'Please upload signed form <img src=x onerror=alert(1)>.',
        referenceCode: 'MIVA-CLR-001',
        statusLabel: 'Correction Required',
        statusTone: 'warning',
        details: [{ label: 'Reviewing Unit', value: 'University Library' }],
      });

      assert.equal(result.delivered, true);
      assert.equal(captured.length, 1);
      assert.equal(captured[0].to, 'student@example.com');
      assert.ok(captured[0].html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
      assert.ok(!captured[0].html.includes('<script>alert(1)</script>'));
      assert.ok(captured[0].text.includes('MIVA-CLR-001'));
    } finally {
      setMailerTestHook(null);
    }
  });
});

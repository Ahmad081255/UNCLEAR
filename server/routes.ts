import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import {
  createAuthMiddleware,
  hashPassword,
  issueAccessToken,
  requireRole,
  revokeAccessToken,
  revokeAllUserTokens,
  verifyPassword,
  type AuthedRequest,
} from './auth.ts';
import {
  createAuditLog,
  createNotification,
  getInstitutionSettings,
  getUploadDir,
  nowUtc,
  recalculateOverallStatus,
  upsertSystemSetting,
  type AppDatabase,
  type AppQueryExecutor,
} from './db.ts';
import {
  dispatchEmailInBackground,
  getMailerStatus,
  isSmtpConfigured,
  sendClearanceEmail,
} from './mailer.ts';
import { cleanseAndReseedDatabase } from './seed.ts';
import {
  runIntegrationSuite,
  runPerformanceSuite,
  runUnitSuite,
  type SuiteExecutionReport,
} from './testRunner.ts';

const ALLOWED_MIME_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png']);
const CLEARANCE_TYPES = [
  'Graduation Clearance',
  'NYSC Mobilisation Clearance',
  'SIWES / Academic Standing Clearance',
  'Transfer / Withdrawal Clearance',
];
const FACULTIES = [
  'School of Computing',
  'School of Management & Social Sciences',
  'School of Allied Health Sciences',
  'School of Communication & Media Studies',
];

function formatCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const ah =
  (fn: (req: AuthedRequest, res: Response, next: NextFunction) => Promise<unknown>) =>
  (req: AuthedRequest, res: Response, next: NextFunction): void => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };

export function registerApiRoutes(
  app: Express,
  db: AppDatabase,
  customUploadDir?: string,
  options: { disableEmail?: boolean } = {}
): void {
  const router = express.Router();
  const requireAuth = createAuthMiddleware(db);
  const uploadDir = customUploadDir ? path.resolve(customUploadDir) : getUploadDir();
  fs.mkdirSync(uploadDir, { recursive: true });
  let testExecutionInProgress = false;
  const emailForceSkip = Boolean(options.disableEmail);

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, uploadDir),
      filename: (_req, file, cb) => {
        const ext = path.extname(file.originalname).toLowerCase();
        const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '';
        cb(null, `${crypto.randomUUID()}${safeExt}`);
      },
    }),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!ALLOWED_MIME_TYPES.has(file.mimetype) || !ALLOWED_EXTENSIONS.has(ext)) {
        cb(new Error('Only PDF, JPG, and PNG files up to 5MB are permitted.'));
        return;
      }
      cb(null, true);
    },
  });

  // ---------------------------------------------------------------------------
  // Public Metadata & Reference Lists
  // ---------------------------------------------------------------------------
  router.get(
    '/meta',
    ah(async (_req: Request, res: Response) => {
      const settings = await getInstitutionSettings(db);
      const isProd = process.env.NODE_ENV === 'production';
      const academicDepartments = await db.all(
        `SELECT department_id, department_name, department_code, faculty, location
         FROM departments
         WHERE is_active = 1 AND unit_type = 'academic'
         ORDER BY department_name ASC`
      );

      const mailer = getMailerStatus();
      res.json({
        institution_name: settings.institution_name,
        institution_short: settings.institution_short,
        institution_address: settings.institution_address,
        registrar_name: settings.registrar_name,
        clearance_portal_title: settings.clearance_portal_title,
        database_driver: db.dialect,
        database_label:
          db.dialect === 'tidb'
            ? 'TiDB Cloud Serverless (MySQL TLS)'
            : 'Local SQLite Fallback',
        email_configured: mailer.configured,
        email_transport: mailer.transport,
        runtime_mode:
          db.dialect === 'tidb' ? 'express_tidb_cloud' : 'preview_express_sqlite',
        production_target: 'Laravel 11 + MySQL (see /laravel-backend)',
        demo_mode: !isProd,
        faculties: FACULTIES,
        clearance_types: CLEARANCE_TYPES,
        academic_departments: academicDepartments,
      });
    })
  );

  router.get(
    '/departments/public',
    ah(async (_req: Request, res: Response) => {
      const rows = await db.all(
        `SELECT department_id, department_name, department_code, unit_type, faculty, is_clearance_unit, location
         FROM departments
         WHERE is_active = 1
         ORDER BY unit_type ASC, department_name ASC`
      );
      res.json({ departments: rows });
    })
  );

  router.get(
    '/sessions/active',
    requireAuth,
    ah(async (_req: Request, res: Response) => {
      const rows = await db.all(
        `SELECT session_id, session_name, is_active, starts_at, ends_at
         FROM clearance_sessions
         WHERE is_active = 1
         ORDER BY session_id DESC`
      );
      res.json({ sessions: rows });
    })
  );

  // ---------------------------------------------------------------------------
  // Authentication & Account Endpoints
  // ---------------------------------------------------------------------------
  router.post(
    '/auth/register',
    ah(async (req: Request, res: Response) => {
      const {
        full_name,
        email,
        password,
        password_confirmation,
        matric_number,
        department_id,
        faculty,
        programme,
        level,
        phone,
        entry_year,
      } = req.body ?? {};

      const errors: Record<string, string> = {};
      if (!full_name || String(full_name).trim().length < 3) {
        errors.full_name = 'Full name must be at least 3 characters.';
      }
      const cleanEmail = String(email ?? '').trim().toLowerCase();
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        errors.email = 'Please provide a valid email address.';
      }
      if (!password || String(password).length < 8) {
        errors.password = 'Password must be at least 8 characters long.';
      }
      if (password !== password_confirmation) {
        errors.password_confirmation = 'Password confirmation does not match.';
      }
      const cleanMatric = String(matric_number ?? '').trim().toUpperCase();
      if (!cleanMatric || cleanMatric.length < 5) {
        errors.matric_number = 'Valid matriculation number is required.';
      }
      const deptIdNum = Number(department_id);
      if (!deptIdNum || Number.isNaN(deptIdNum)) {
        errors.department_id = 'Please select your academic department.';
      }
      if (!faculty || String(faculty).trim().length < 3) {
        errors.faculty = 'Faculty / School is required.';
      }
      if (!programme || String(programme).trim().length < 3) {
        errors.programme = 'Degree programme is required.';
      }
      if (!level || String(level).trim().length < 2) {
        errors.level = 'Academic level is required.';
      }

      if (Object.keys(errors).length > 0) {
        res.status(422).json({ message: 'Validation failed.', errors });
        return;
      }

      const dept = await db.get<{
        department_id: number;
        unit_type: string;
        is_active: number;
      }>(
        `SELECT department_id, unit_type, is_active
         FROM departments
         WHERE department_id = ?`,
        [deptIdNum]
      );

      if (!dept || Number(dept.is_active) !== 1 || dept.unit_type !== 'academic') {
        res.status(422).json({
          message: 'Selected academic department is invalid or inactive.',
          errors: { department_id: 'Selected academic department is invalid.' },
        });
        return;
      }

      const emailTaken = await db.get('SELECT user_id FROM users WHERE email = ?', [cleanEmail]);
      if (emailTaken) {
        res.status(422).json({
          message: 'An account with this email already exists.',
          errors: { email: 'Email address is already registered.' },
        });
        return;
      }

      const matricTaken = await db.get(
        'SELECT student_id FROM students WHERE matric_number = ?',
        [cleanMatric]
      );
      if (matricTaken) {
        res.status(422).json({
          message: 'A student with this matriculation number already exists.',
          errors: { matric_number: 'Matriculation number is already registered.' },
        });
        return;
      }

      const studentRole = await db.get<{ role_id: number }>(
        "SELECT role_id FROM roles WHERE role_name = 'student'"
      );
      if (!studentRole) {
        res.status(500).json({ message: 'Student role is not configured.' });
        return;
      }

      const pwHash = hashPassword(String(password));
      const { userId, token } = await db.transaction(async (tx) => {
        const userInsert = await tx.run(
          `INSERT INTO users (role_id, department_id, full_name, email, password_hash, account_status, last_login_at)
           VALUES (?, ?, ?, ?, ?, 'active', ?)`,
          [studentRole.role_id, deptIdNum, String(full_name).trim(), cleanEmail, pwHash, nowUtc()]
        );
        const createdUserId = userInsert.insertId;

        const studentInsert = await tx.run(
          `INSERT INTO students (user_id, department_id, matric_number, faculty, programme, level, phone, entry_year)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            createdUserId,
            deptIdNum,
            cleanMatric,
            String(faculty).trim(),
            String(programme).trim(),
            String(level).trim(),
            phone ? String(phone).trim() : null,
            entry_year ? String(entry_year).trim() : null,
          ]
        );
        const studentId = studentInsert.insertId;
        const issuedToken = await issueAccessToken(tx, createdUserId);

        await createAuditLog(tx, {
          actorUserId: createdUserId,
          actorName: String(full_name).trim(),
          actorRole: 'student',
          action: 'STUDENT_REGISTERED',
          targetType: 'student',
          targetId: studentId,
          details: `Student registered with matriculation number ${cleanMatric}.`,
        });

        await createNotification(tx, {
          userId: createdUserId,
          title: 'Welcome to the Clearance Portal',
          message:
            'Your student account is active. Verify your profile details and submit a clearance request when ready.',
          type: 'info',
        });

        return { userId: createdUserId, token: issuedToken };
      });

      const profile = await fetchFullUserPayload(db, userId);
      const settings = await getInstitutionSettings(db);
      dispatchEmailInBackground(
        {
          toEmail: cleanEmail,
          toName: String(full_name).trim(),
          subject: `[${settings.institution_short}] Welcome to the Clearance Portal`,
          heading: 'Student Account Activated',
          bodyText:
            'Your student clearance portal account has been created successfully. Verify your academic profile details and submit your clearance application when ready.',
          statusLabel: 'Account Active',
          statusTone: 'info',
          details: [
            { label: 'Matriculation Number', value: cleanMatric },
            { label: 'Faculty', value: String(faculty).trim() },
            { label: 'Programme', value: String(programme).trim() },
            { label: 'Level', value: String(level).trim() },
          ],
          ctaLabel: 'Open Clearance Dashboard',
          institutionName: settings.institution_name,
        },
        { forceSkip: emailForceSkip }
      );

      res.status(201).json({
        message: 'Student registration successful.',
        token,
        ...profile,
      });
    })
  );

  router.post(
    '/auth/login',
    ah(async (req: Request, res: Response) => {
      const email = String(req.body?.email ?? '').trim().toLowerCase();
      const password = String(req.body?.password ?? '');

      if (!email || !password) {
        res.status(422).json({ message: 'Email and password are required.' });
        return;
      }

      const userRow = await db.get<{
        user_id: number;
        full_name: string;
        email: string;
        password_hash: string;
        account_status: string;
        role_name: string;
      }>(
        `SELECT u.user_id, u.full_name, u.email, u.password_hash, u.account_status, r.role_name
         FROM users u
         JOIN roles r ON r.role_id = u.role_id
         WHERE u.email = ?`,
        [email]
      );

      if (!userRow || !verifyPassword(password, userRow.password_hash)) {
        res.status(401).json({ message: 'Invalid email address or password.' });
        return;
      }

      if (userRow.account_status !== 'active') {
        res.status(403).json({
          message: 'Your account has been deactivated. Contact the system administrator.',
        });
        return;
      }

      const ts = nowUtc();
      await db.run('UPDATE users SET last_login_at = ?, updated_at = ? WHERE user_id = ?', [
        ts,
        ts,
        userRow.user_id,
      ]);
      const token = await issueAccessToken(db, userRow.user_id);

      await createAuditLog(db, {
        actorUserId: userRow.user_id,
        actorName: userRow.full_name,
        actorRole: userRow.role_name,
        action: 'USER_LOGIN',
        targetType: 'user',
        targetId: userRow.user_id,
        details: `${userRow.email} signed in.`,
      });

      const profile = await fetchFullUserPayload(db, userRow.user_id);
      res.json({
        message: 'Login successful.',
        token,
        ...profile,
      });
    })
  );

  router.post(
    '/auth/logout',
    requireAuth,
    ah(async (req: AuthedRequest, res: Response) => {
      if (req.authTokenHash) {
        await revokeAccessToken(db, req.authTokenHash);
      }
      if (req.authUser) {
        await createAuditLog(db, {
          actorUserId: req.authUser.user_id,
          actorName: req.authUser.full_name,
          actorRole: req.authUser.role_name,
          action: 'USER_LOGOUT',
          targetType: 'user',
          targetId: req.authUser.user_id,
          details: `${req.authUser.email} signed out.`,
        });
      }
      res.json({ message: 'Logged out successfully.' });
    })
  );

  router.get(
    '/auth/me',
    requireAuth,
    ah(async (req: AuthedRequest, res: Response) => {
      const profile = await fetchFullUserPayload(db, req.authUser!.user_id);
      res.json(profile);
    })
  );

  router.put(
    '/auth/account',
    requireAuth,
    ah(async (req: AuthedRequest, res: Response) => {
      const userId = req.authUser!.user_id;
      const { full_name, current_password, new_password, new_password_confirmation } =
        req.body ?? {};
      const ts = nowUtc();

      if (full_name && String(full_name).trim().length >= 3) {
        await db.run('UPDATE users SET full_name = ?, updated_at = ? WHERE user_id = ?', [
          String(full_name).trim(),
          ts,
          userId,
        ]);
      }

      if (new_password) {
        if (String(new_password).length < 8) {
          res.status(422).json({ message: 'New password must be at least 8 characters.' });
          return;
        }
        if (new_password !== new_password_confirmation) {
          res.status(422).json({ message: 'New password confirmation does not match.' });
          return;
        }
        const row = await db.get<{ password_hash: string }>(
          'SELECT password_hash FROM users WHERE user_id = ?',
          [userId]
        );
        if (!row || !current_password || !verifyPassword(String(current_password), row.password_hash)) {
          res.status(422).json({ message: 'Current password is incorrect.' });
          return;
        }
        const nextHash = hashPassword(String(new_password));
        await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE user_id = ?', [
          nextHash,
          nowUtc(),
          userId,
        ]);
        await createAuditLog(db, {
          actorUserId: userId,
          actorName: req.authUser!.full_name,
          actorRole: req.authUser!.role_name,
          action: 'PASSWORD_CHANGED',
          targetType: 'user',
          targetId: userId,
          details: 'Account password updated by user.',
        });
      }

      const payload = await fetchFullUserPayload(db, userId);
      res.json({
        message: 'Account settings updated.',
        ...payload,
      });
    })
  );

  // ---------------------------------------------------------------------------
  // Notifications (All Authenticated Users)
  // ---------------------------------------------------------------------------
  router.get(
    '/notifications',
    requireAuth,
    ah(async (req: AuthedRequest, res: Response) => {
      const unreadOnly = req.query.unread_only === '1';
      const sql = unreadOnly
        ? `SELECT * FROM notifications WHERE user_id = ? AND is_read = 0 ORDER BY created_at DESC LIMIT 100`
        : `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`;
      const notifications = await db.all(sql, [req.authUser!.user_id]);
      const unreadRow = await db.get<{ count: number }>(
        'SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0',
        [req.authUser!.user_id]
      );

      res.json({ notifications, unread_count: Number(unreadRow?.count ?? 0) });
    })
  );

  router.patch(
    '/notifications/:id/read',
    requireAuth,
    ah(async (req: AuthedRequest, res: Response) => {
      const notificationId = Number(req.params.id);
      const existing = await db.get<{ notification_id: number; user_id: number }>(
        'SELECT notification_id, user_id FROM notifications WHERE notification_id = ?',
        [notificationId]
      );

      if (!existing) {
        res.status(404).json({ message: 'Notification not found.' });
        return;
      }
      if (Number(existing.user_id) !== req.authUser!.user_id) {
        res.status(403).json({ message: 'Forbidden.' });
        return;
      }

      await db.run('UPDATE notifications SET is_read = 1, read_at = ? WHERE notification_id = ?', [
        nowUtc(),
        notificationId,
      ]);
      res.json({ message: 'Notification marked as read.' });
    })
  );

  router.post(
    '/notifications/read-all',
    requireAuth,
    ah(async (req: AuthedRequest, res: Response) => {
      await db.run(
        'UPDATE notifications SET is_read = 1, read_at = ? WHERE user_id = ? AND is_read = 0',
        [nowUtc(), req.authUser!.user_id]
      );
      res.json({ message: 'All notifications marked as read.' });
    })
  );

  // ---------------------------------------------------------------------------
  // Authenticated Document Download (Student owner, Assigned Staff, or Admin)
  // ---------------------------------------------------------------------------
  router.get(
    '/documents/:docId/download',
    requireAuth,
    ah(async (req: AuthedRequest, res: Response) => {
      const docId = Number(req.params.docId);
      const doc = await db.get<{
        document_id: number;
        request_id: number;
        department_id: number | null;
        student_user_id: number;
        original_name: string;
        stored_name: string;
        mime_type: string;
      }>(
        `SELECT d.*, cr.student_id, s.user_id AS student_user_id
         FROM clearance_documents d
         JOIN clearance_requests cr ON cr.request_id = d.request_id
         JOIN students s ON s.student_id = cr.student_id
         WHERE d.document_id = ?`,
        [docId]
      );

      if (!doc) {
        res.status(404).json({ message: 'Document not found.' });
        return;
      }

      const user = req.authUser!;
      let authorized = false;

      if (user.role_name === 'admin') {
        authorized = true;
      } else if (user.role_name === 'student' && Number(doc.student_user_id) === user.user_id) {
        authorized = true;
      } else if (
        (user.role_name === 'departmental_staff' || user.role_name === 'department_head') &&
        user.department_id
      ) {
        const assigned = await db.get(
          'SELECT approval_id FROM clearance_approvals WHERE request_id = ? AND department_id = ?',
          [doc.request_id, user.department_id]
        );
        if (assigned) {
          authorized = true;
        }
      }

      if (!authorized) {
        res
          .status(403)
          .json({ message: 'Forbidden: You are not authorised to access this document.' });
        return;
      }

      const resolvedPath = path.resolve(uploadDir, path.basename(doc.stored_name));
      if (!resolvedPath.startsWith(uploadDir + path.sep) || !fs.existsSync(resolvedPath)) {
        res.status(404).json({ message: 'Stored document file could not be found.' });
        return;
      }

      res.setHeader('Content-Type', doc.mime_type);
      res.setHeader(
        'Content-Disposition',
        `inline; filename="${doc.original_name.replace(/[^a-zA-Z0-9._-]/g, '_')}"`
      );
      res.sendFile(resolvedPath);
    })
  );

  // ---------------------------------------------------------------------------
  // Student Endpoints
  // ---------------------------------------------------------------------------
  router.get(
    '/student/profile',
    requireAuth,
    requireRole('student'),
    ah(async (req: AuthedRequest, res: Response) => {
      res.json(await fetchFullUserPayload(db, req.authUser!.user_id));
    })
  );

  router.put(
    '/student/profile',
    requireAuth,
    requireRole('student'),
    ah(async (req: AuthedRequest, res: Response) => {
      const userId = req.authUser!.user_id;
      const {
        full_name,
        matric_number,
        department_id,
        faculty,
        programme,
        level,
        phone,
        entry_year,
      } = req.body ?? {};

      const student = await db.get<{
        student_id: number;
        matric_number: string;
        department_id: number;
      }>('SELECT * FROM students WHERE user_id = ?', [userId]);

      if (!student) {
        res.status(404).json({ message: 'Student profile not found.' });
        return;
      }

      if (!full_name || !matric_number || !department_id || !faculty || !programme || !level) {
        res.status(422).json({
          message:
            'Full name, matriculation number, department, faculty, programme, and level are required.',
        });
        return;
      }

      const cleanMatric = String(matric_number).trim().toUpperCase();
      const dupMatric = await db.get(
        'SELECT student_id FROM students WHERE matric_number = ? AND student_id != ?',
        [cleanMatric, student.student_id]
      );
      if (dupMatric) {
        res.status(422).json({
          message: 'Another student is already registered with this matriculation number.',
        });
        return;
      }

      const deptIdNum = Number(department_id);
      const dept = await db.get(
        "SELECT department_id FROM departments WHERE department_id = ? AND unit_type = 'academic' AND is_active = 1",
        [deptIdNum]
      );
      if (!dept) {
        res.status(422).json({ message: 'Invalid academic department selected.' });
        return;
      }

      const ts = nowUtc();
      await db.transaction(async (tx) => {
        await tx.run('UPDATE users SET full_name = ?, department_id = ?, updated_at = ? WHERE user_id = ?', [
          String(full_name).trim(),
          deptIdNum,
          ts,
          userId,
        ]);

        await tx.run(
          `UPDATE students
           SET department_id = ?, matric_number = ?, faculty = ?, programme = ?, level = ?, phone = ?, entry_year = ?, updated_at = ?
           WHERE student_id = ?`,
          [
            deptIdNum,
            cleanMatric,
            String(faculty).trim(),
            String(programme).trim(),
            String(level).trim(),
            phone ? String(phone).trim() : null,
            entry_year ? String(entry_year).trim() : null,
            ts,
            student.student_id,
          ]
        );

        await createAuditLog(tx, {
          actorUserId: userId,
          actorName: String(full_name).trim(),
          actorRole: 'student',
          action: 'STUDENT_PROFILE_UPDATED',
          targetType: 'student',
          targetId: student.student_id,
          details: `Updated student biodata for ${cleanMatric}.`,
        });
      });

      const payload = await fetchFullUserPayload(db, userId);
      res.json({
        message: 'Student profile updated successfully.',
        ...payload,
      });
    })
  );

  router.get(
    '/student/requirements',
    requireAuth,
    requireRole('student'),
    ah(async (req: AuthedRequest, res: Response) => {
      const student = await db.get<{ department_id: number }>(
        'SELECT department_id FROM students WHERE user_id = ?',
        [req.authUser!.user_id]
      );

      if (!student) {
        res.status(404).json({ message: 'Student record not found.' });
        return;
      }

      const clearanceType = String(req.query.clearance_type ?? '').trim();
      const rows = await db.all(
        `SELECT r.*, d.department_name, d.department_code, d.unit_type, d.location
         FROM clearance_requirements r
         JOIN departments d ON d.department_id = r.department_id
         WHERE r.is_active = 1
           AND d.is_active = 1
           AND (d.is_clearance_unit = 1 OR d.department_id = ?)
           AND (? = '' OR r.clearance_type = 'All' OR r.clearance_type = ?)
         ORDER BY d.unit_type ASC, d.department_name ASC, r.requirement_id ASC`,
        [student.department_id, clearanceType, clearanceType]
      );

      res.json({ requirements: rows });
    })
  );

  router.get(
    '/student/clearance-requests',
    requireAuth,
    requireRole('student'),
    ah(async (req: AuthedRequest, res: Response) => {
      const student = await db.get<{ student_id: number }>(
        'SELECT student_id FROM students WHERE user_id = ?',
        [req.authUser!.user_id]
      );
      if (!student) {
        res.status(404).json({ message: 'Student profile not found.' });
        return;
      }

      const requests = await db.all<Record<string, unknown>>(
        `SELECT cr.*, cs.session_name
         FROM clearance_requests cr
         JOIN clearance_sessions cs ON cs.session_id = cr.session_id
         WHERE cr.student_id = ?
         ORDER BY cr.submitted_at DESC, cr.request_id DESC`,
        [student.student_id]
      );

      const enriched = await Promise.all(
        requests.map(async (item) => {
          const reqId = Number(item.request_id);
          const [approvals, documents] = await Promise.all([
            fetchRequestApprovals(db, reqId),
            fetchRequestDocuments(db, reqId),
          ]);
          const counts = summarizeApprovalCounts(approvals);
          return {
            ...item,
            approvals,
            documents,
            ...counts,
          };
        })
      );

      res.json({ requests: enriched });
    })
  );

  router.post(
    '/student/clearance-requests',
    requireAuth,
    requireRole('student'),
    ah(async (req: AuthedRequest, res: Response) => {
      const user = req.authUser!;
      const student = await db.get<{
        student_id: number;
        department_id: number;
        matric_number: string;
        faculty: string;
        programme: string;
        level: string;
      }>('SELECT * FROM students WHERE user_id = ?', [user.user_id]);

      if (
        !student ||
        !student.matric_number ||
        !student.department_id ||
        !student.faculty ||
        !student.programme ||
        !student.level
      ) {
        res.status(422).json({
          message:
            'Please complete all required student profile fields before submitting a clearance request.',
        });
        return;
      }

      const { session_id, clearance_type, justification, student_notes, declaration_accepted } =
        req.body ?? {};

      const sessionIdNum = Number(session_id);
      if (!sessionIdNum || Number.isNaN(sessionIdNum)) {
        res.status(422).json({ message: 'Please select an active academic session.' });
        return;
      }

      const session = await db.get<{
        session_id: number;
        session_name: string;
        is_active: number;
      }>('SELECT session_id, session_name, is_active FROM clearance_sessions WHERE session_id = ?', [
        sessionIdNum,
      ]);

      if (!session || Number(session.is_active) !== 1) {
        res.status(422).json({ message: 'The selected academic session is closed or invalid.' });
        return;
      }

      const cleanType = String(clearance_type ?? '').trim();
      if (!cleanType || !CLEARANCE_TYPES.includes(cleanType)) {
        res.status(422).json({ message: 'Please select a valid clearance type.' });
        return;
      }

      const cleanJustification = String(justification ?? '').trim();
      if (cleanJustification.length < 10) {
        res.status(422).json({
          message: 'Please provide a brief justification (at least 10 characters).',
        });
        return;
      }

      if (!declaration_accepted) {
        res.status(422).json({
          message: 'You must confirm the student clearance declaration before submitting.',
        });
        return;
      }

      const duplicate = await db.get<{
        request_id: number;
        reference_code: string;
        overall_status: string;
      }>(
        `SELECT request_id, reference_code, overall_status
         FROM clearance_requests
         WHERE student_id = ? AND session_id = ? AND clearance_type = ? AND overall_status != 'rejected'`,
        [student.student_id, sessionIdNum, cleanType]
      );

      if (duplicate) {
        res.status(409).json({
          message: `Duplicate submission blocked: You already have an active ${cleanType} request (${duplicate.reference_code}, status: ${duplicate.overall_status}) for ${session.session_name}.`,
        });
        return;
      }

      const mandatoryUnits = await db.all<{
        department_id: number;
        department_name: string;
      }>(
        `SELECT department_id, department_name
         FROM departments
         WHERE is_active = 1 AND (department_id = ? OR is_clearance_unit = 1)
         ORDER BY unit_type ASC, department_id ASC`,
        [student.department_id]
      );

      if (mandatoryUnits.length === 0) {
        res.status(500).json({ message: 'No clearance units are currently configured.' });
        return;
      }

      const settings = await getInstitutionSettings(db);
      const shortCode = (settings.institution_short || 'UNI')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
      const year = new Date().getFullYear();

      const requestId = await db.transaction(async (tx) => {
        const countRow = await tx.get<{ cnt: number }>(
          'SELECT COUNT(*) AS cnt FROM clearance_requests'
        );
        const seq = String(Number(countRow?.cnt ?? 0) + 1).padStart(4, '0');
        const referenceCode = `${shortCode}-CLR-${year}-${seq}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        const ts = nowUtc();

        const insertReq = await tx.run(
          `INSERT INTO clearance_requests
           (reference_code, student_id, session_id, clearance_type, justification, student_notes, overall_status, submitted_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
          [
            referenceCode,
            student.student_id,
            sessionIdNum,
            cleanType,
            cleanJustification,
            student_notes ? String(student_notes).trim() : null,
            ts,
            ts,
            ts,
          ]
        );
        const createdReqId = insertReq.insertId;

        for (const unit of mandatoryUnits) {
          await tx.run(
            `INSERT INTO clearance_approvals (request_id, department_id, decision, created_at, updated_at)
             VALUES (?, ?, 'pending', ?, ?)`,
            [createdReqId, unit.department_id, ts, ts]
          );
        }

        await recalculateOverallStatus(tx, createdReqId);

        await createNotification(tx, {
          userId: user.user_id,
          requestId: createdReqId,
          title: 'Clearance Request Submitted',
          message: `Request ${referenceCode} (${cleanType}) has been routed to ${mandatoryUnits.length} university units for review.`,
          type: 'info',
        });

        await createAuditLog(tx, {
          actorUserId: user.user_id,
          actorName: user.full_name,
          actorRole: user.role_name,
          action: 'CLEARANCE_SUBMITTED',
          targetType: 'clearance_request',
          targetId: createdReqId,
          details: `Submitted ${referenceCode} (${cleanType}) for ${session.session_name} across ${mandatoryUnits.length} units.`,
        });

        return { createdReqId, referenceCode };
      });

      const detail = await fetchSingleRequestDetail(db, requestId.createdReqId);
      dispatchEmailInBackground(
        {
          toEmail: user.email,
          toName: user.full_name,
          subject: `[${settings.institution_short}] Clearance Request Submitted (${requestId.referenceCode})`,
          heading: 'Clearance Application Routed for Review',
          bodyText: `Your ${cleanType} request has been submitted and automatically routed to ${mandatoryUnits.length} authorised university units for verification.`,
          referenceCode: requestId.referenceCode,
          statusLabel: 'Pending Departmental Review',
          statusTone: 'info',
          details: [
            { label: 'Clearance Type', value: cleanType },
            { label: 'Academic Session', value: session.session_name },
            { label: 'Assigned Units', value: `${mandatoryUnits.length} clearance units` },
          ],
          ctaLabel: 'Track Clearance Progress',
          institutionName: settings.institution_name,
        },
        { forceSkip: emailForceSkip }
      );

      res.status(201).json({
        message: 'Clearance application submitted and routed to all required units.',
        request: detail,
      });
    })
  );

  router.get(
    '/student/clearance-requests/:id',
    requireAuth,
    requireRole('student'),
    ah(async (req: AuthedRequest, res: Response) => {
      const requestId = Number(req.params.id);
      const student = await db.get<{ student_id: number }>(
        'SELECT student_id FROM students WHERE user_id = ?',
        [req.authUser!.user_id]
      );

      const detail = await fetchSingleRequestDetail(db, requestId);
      if (!detail) {
        res.status(404).json({ message: 'Clearance request not found.' });
        return;
      }
      if (!student || Number(detail.student_id) !== Number(student.student_id)) {
        res
          .status(403)
          .json({ message: 'Forbidden: You can only view your own clearance requests.' });
        return;
      }

      res.json({ request: detail });
    })
  );

  router.put(
    '/student/clearance-requests/:id/resubmit',
    requireAuth,
    requireRole('student'),
    ah(async (req: AuthedRequest, res: Response) => {
      const requestId = Number(req.params.id);
      const user = req.authUser!;
      const student = await db.get<{ student_id: number }>(
        'SELECT student_id FROM students WHERE user_id = ?',
        [user.user_id]
      );

      const existing = await db.get<{
        request_id: number;
        student_id: number;
        reference_code: string;
        overall_status: string;
        justification: string;
      }>('SELECT * FROM clearance_requests WHERE request_id = ?', [requestId]);

      if (!existing) {
        res.status(404).json({ message: 'Clearance request not found.' });
        return;
      }
      if (!student || Number(existing.student_id) !== Number(student.student_id)) {
        res.status(403).json({ message: 'Forbidden.' });
        return;
      }
      if (existing.overall_status !== 'correction_required') {
        res.status(422).json({
          message: 'Resubmission is only permitted when a unit has requested corrections.',
        });
        return;
      }

      const { justification, student_notes } = req.body ?? {};
      const nextJustification = justification
        ? String(justification).trim()
        : existing.justification;
      if (nextJustification.length < 10) {
        res.status(422).json({ message: 'Updated justification must be at least 10 characters.' });
        return;
      }

      const ts = nowUtc();
      const resubmittedUnitNames = await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE clearance_requests
           SET justification = ?, student_notes = ?, updated_at = ?
           WHERE request_id = ?`,
          [nextJustification, student_notes ? String(student_notes).trim() : null, ts, requestId]
        );

        const correctionUnits = await tx.all<{ approval_id: number; department_name: string }>(
          `SELECT ca.approval_id, d.department_name
           FROM clearance_approvals ca
           JOIN departments d ON d.department_id = ca.department_id
           WHERE ca.request_id = ? AND ca.decision = 'correction_required'`,
          [requestId]
        );

        await tx.run(
          `UPDATE clearance_approvals
           SET decision = 'pending',
               reviewed_by = NULL,
               reviewed_at = NULL,
               remarks = 'Corrections submitted by student; awaiting unit re-review.',
               updated_at = ?
           WHERE request_id = ? AND decision = 'correction_required'`,
          [ts, requestId]
        );

        const nextOverall = await recalculateOverallStatus(tx, requestId);

        await createNotification(tx, {
          userId: user.user_id,
          requestId,
          title: 'Corrections Resubmitted',
          message: `Updated details for ${existing.reference_code} were resubmitted to ${correctionUnits.map((u) => u.department_name).join(', ')}.`,
          type: 'info',
        });

        await createAuditLog(tx, {
          actorUserId: user.user_id,
          actorName: user.full_name,
          actorRole: user.role_name,
          action: 'CLEARANCE_RESUBMITTED',
          targetType: 'clearance_request',
          targetId: requestId,
          details: `Student resubmitted ${existing.reference_code} after corrections. Status is now ${nextOverall}.`,
        });

        return correctionUnits.map((u) => u.department_name);
      });

      const settings = await getInstitutionSettings(db);
      dispatchEmailInBackground(
        {
          toEmail: user.email,
          toName: user.full_name,
          subject: `[${settings.institution_short}] Corrections Resubmitted (${existing.reference_code})`,
          heading: 'Corrected Clearance Details Resubmitted',
          bodyText: `Your updated clearance information for ${existing.reference_code} has been returned to the requesting unit(s) for re-evaluation.`,
          referenceCode: existing.reference_code,
          statusLabel: 'Awaiting Unit Re-Review',
          statusTone: 'info',
          details: [
            {
              label: 'Units Notified',
              value: resubmittedUnitNames.join(', ') || 'Requesting Unit(s)',
            },
          ],
          ctaLabel: 'View Clearance Status',
          institutionName: settings.institution_name,
        },
        { forceSkip: emailForceSkip }
      );

      res.json({
        message: 'Corrected clearance information resubmitted for review.',
        request: await fetchSingleRequestDetail(db, requestId),
      });
    })
  );

  router.post(
    '/student/clearance-requests/:id/documents',
    requireAuth,
    requireRole('student'),
    (req: AuthedRequest, res: Response, next: NextFunction) => {
      upload.single('document')(req, res, (err) => {
        if (err) {
          res.status(422).json({ message: err.message || 'File upload failed.' });
          return;
        }
        next();
      });
    },
    ah(async (req: AuthedRequest, res: Response) => {
      const requestId = Number(req.params.id);
      const user = req.authUser!;
      const file = req.file;

      if (!file) {
        res.status(422).json({ message: 'Please select a PDF, JPG, or PNG document to upload.' });
        return;
      }

      const cleanupUploadedFile = () => {
        if (file.path && fs.existsSync(file.path)) {
          fs.unlinkSync(file.path);
        }
      };

      const student = await db.get<{ student_id: number }>(
        'SELECT student_id FROM students WHERE user_id = ?',
        [user.user_id]
      );

      const requestRow = await db.get<{
        request_id: number;
        student_id: number;
        overall_status: string;
        reference_code: string;
      }>(
        'SELECT request_id, student_id, overall_status, reference_code FROM clearance_requests WHERE request_id = ?',
        [requestId]
      );

      if (!requestRow || !student || Number(requestRow.student_id) !== Number(student.student_id)) {
        cleanupUploadedFile();
        res
          .status(403)
          .json({ message: 'You are not authorised to upload documents to this request.' });
        return;
      }

      if (requestRow.overall_status === 'approved') {
        cleanupUploadedFile();
        res
          .status(422)
          .json({ message: 'Cannot modify documents on an already approved clearance request.' });
        return;
      }

      const documentLabel = String(req.body?.document_label ?? '').trim() || file.originalname;
      const departmentId = req.body?.department_id ? Number(req.body.department_id) : null;
      const requirementId = req.body?.requirement_id ? Number(req.body.requirement_id) : null;

      const inserted = await db.run(
        `INSERT INTO clearance_documents
         (request_id, department_id, requirement_id, uploaded_by, document_label, original_name, stored_name, mime_type, file_size, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          requestId,
          departmentId,
          requirementId,
          user.user_id,
          documentLabel,
          file.originalname,
          file.filename,
          file.mimetype,
          file.size,
          nowUtc(),
        ]
      );

      await createAuditLog(db, {
        actorUserId: user.user_id,
        actorName: user.full_name,
        actorRole: user.role_name,
        action: 'DOCUMENT_UPLOADED',
        targetType: 'clearance_document',
        targetId: inserted.insertId,
        details: `Uploaded "${documentLabel}" (${file.originalname}) for ${requestRow.reference_code}.`,
      });

      res.status(201).json({
        message: 'Supporting document uploaded successfully.',
        documents: await fetchRequestDocuments(db, requestId),
      });
    })
  );

  router.delete(
    '/student/documents/:docId',
    requireAuth,
    requireRole('student'),
    ah(async (req: AuthedRequest, res: Response) => {
      const docId = Number(req.params.docId);
      const user = req.authUser!;
      const doc = await db.get<{
        document_id: number;
        stored_name: string;
        overall_status: string;
        owner_user_id: number;
        original_name: string;
      }>(
        `SELECT d.*, cr.overall_status, s.user_id AS owner_user_id
         FROM clearance_documents d
         JOIN clearance_requests cr ON cr.request_id = d.request_id
         JOIN students s ON s.student_id = cr.student_id
         WHERE d.document_id = ?`,
        [docId]
      );

      if (!doc) {
        res.status(404).json({ message: 'Document not found.' });
        return;
      }
      if (Number(doc.owner_user_id) !== user.user_id) {
        res.status(403).json({ message: 'Forbidden.' });
        return;
      }
      if (doc.overall_status === 'approved') {
        res.status(422).json({ message: 'Documents on approved requests cannot be deleted.' });
        return;
      }

      await db.run('DELETE FROM clearance_documents WHERE document_id = ?', [docId]);
      const filePath = path.resolve(uploadDir, path.basename(doc.stored_name));
      if (filePath.startsWith(uploadDir + path.sep) && fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }

      res.json({ message: 'Document removed.' });
    })
  );

  router.get(
    '/student/clearance-requests/:id/summary',
    requireAuth,
    requireRole('student'),
    ah(async (req: AuthedRequest, res: Response) => {
      const requestId = Number(req.params.id);
      const student = await db.get<{ student_id: number }>(
        'SELECT student_id FROM students WHERE user_id = ?',
        [req.authUser!.user_id]
      );

      const detail = await fetchSingleRequestDetail(db, requestId);
      if (!detail) {
        res.status(404).json({ message: 'Clearance request not found.' });
        return;
      }
      if (!student || Number(detail.student_id) !== Number(student.student_id)) {
        res.status(403).json({ message: 'Forbidden.' });
        return;
      }

      const allApproved =
        detail.approvals.length > 0 &&
        detail.approvals.every((a: { decision: string }) => a.decision === 'approved');

      if (detail.overall_status !== 'approved' || !allApproved) {
        res.status(422).json({
          message:
            'Clearance summary certificate is only available once all required units have approved.',
        });
        return;
      }

      res.json({
        summary: {
          institution: await getInstitutionSettings(db),
          request: detail,
          verified_at: new Date().toISOString(),
        },
      });
    })
  );

  // ---------------------------------------------------------------------------
  // Departmental Personnel Endpoints
  // ---------------------------------------------------------------------------
  router.get(
    '/staff/dashboard',
    requireAuth,
    requireRole('departmental_staff', 'department_head'),
    ah(async (req: AuthedRequest, res: Response) => {
      const deptId = req.authUser!.department_id;
      if (!deptId) {
        res.status(422).json({
          message: 'Your staff account is not assigned to a department or clearance unit.',
        });
        return;
      }

      const counts = await db.get<Record<string, number>>(
        `SELECT
           COUNT(*) AS total,
           SUM(CASE WHEN decision = 'pending' THEN 1 ELSE 0 END) AS pending,
           SUM(CASE WHEN decision = 'approved' THEN 1 ELSE 0 END) AS approved,
           SUM(CASE WHEN decision = 'rejected' THEN 1 ELSE 0 END) AS rejected,
           SUM(CASE WHEN decision = 'correction_required' THEN 1 ELSE 0 END) AS correction_required
         FROM clearance_approvals
         WHERE department_id = ?`,
        [deptId]
      );

      const recentTasks = await db.all(
        `SELECT
           ca.approval_id, ca.request_id, ca.decision, ca.remarks, ca.reviewed_at, ca.created_at,
           cr.reference_code, cr.clearance_type, cr.overall_status, cr.submitted_at,
           cs.session_name,
           s.matric_number, s.programme, s.level, s.faculty,
           u.full_name AS student_name, u.email AS student_email,
           sd.department_name AS student_department
         FROM clearance_approvals ca
         JOIN clearance_requests cr ON cr.request_id = ca.request_id
         JOIN clearance_sessions cs ON cs.session_id = cr.session_id
         JOIN students s ON s.student_id = cr.student_id
         JOIN users u ON u.user_id = s.user_id
         JOIN departments sd ON sd.department_id = s.department_id
         WHERE ca.department_id = ?
         ORDER BY CASE WHEN ca.decision = 'pending' THEN 0 ELSE 1 END, cr.submitted_at DESC
         LIMIT 10`,
        [deptId]
      );

      res.json({
        counts: {
          total: Number(counts?.total ?? 0),
          pending: Number(counts?.pending ?? 0),
          approved: Number(counts?.approved ?? 0),
          rejected: Number(counts?.rejected ?? 0),
          correction_required: Number(counts?.correction_required ?? 0),
        },
        recent_tasks: recentTasks,
      });
    })
  );

  router.get(
    '/staff/requests',
    requireAuth,
    requireRole('departmental_staff', 'department_head'),
    ah(async (req: AuthedRequest, res: Response) => {
      const deptId = req.authUser!.department_id;
      if (!deptId) {
        res.status(422).json({ message: 'Staff account has no assigned department.' });
        return;
      }

      const q = String(req.query.q ?? '').trim().toLowerCase();
      const decision = String(req.query.decision ?? 'all').trim();
      const sessionId = String(req.query.session_id ?? 'all').trim();

      let sql = `
        SELECT
          ca.approval_id, ca.request_id, ca.department_id, ca.decision, ca.remarks, ca.reviewed_at,
          cr.reference_code, cr.clearance_type, cr.justification, cr.overall_status, cr.submitted_at,
          cs.session_id, cs.session_name,
          s.student_id, s.matric_number, s.programme, s.level, s.faculty,
          u.full_name AS student_name, u.email AS student_email,
          sd.department_name AS student_department,
          rev.full_name AS reviewed_by_name
        FROM clearance_approvals ca
        JOIN clearance_requests cr ON cr.request_id = ca.request_id
        JOIN clearance_sessions cs ON cs.session_id = cr.session_id
        JOIN students s ON s.student_id = cr.student_id
        JOIN users u ON u.user_id = s.user_id
        JOIN departments sd ON sd.department_id = s.department_id
        LEFT JOIN users rev ON rev.user_id = ca.reviewed_by
        WHERE ca.department_id = ?
      `;
      const params: Array<string | number> = [deptId];

      if (decision && decision !== 'all') {
        sql += ' AND ca.decision = ?';
        params.push(decision);
      }
      if (sessionId && sessionId !== 'all' && !Number.isNaN(Number(sessionId))) {
        sql += ' AND cr.session_id = ?';
        params.push(Number(sessionId));
      }
      if (q) {
        sql +=
          ' AND (LOWER(u.full_name) LIKE ? OR LOWER(s.matric_number) LIKE ? OR LOWER(cr.reference_code) LIKE ? OR LOWER(s.programme) LIKE ?)';
        const like = `%${q}%`;
        params.push(like, like, like, like);
      }

      sql += " ORDER BY CASE WHEN ca.decision = 'pending' THEN 0 ELSE 1 END, cr.submitted_at DESC";

      const items = await db.all(sql, params);
      res.json({ requests: items });
    })
  );

  router.get(
    '/staff/requests/:approvalId',
    requireAuth,
    requireRole('departmental_staff', 'department_head'),
    ah(async (req: AuthedRequest, res: Response) => {
      const approvalId = Number(req.params.approvalId);
      const user = req.authUser!;

      const approval = await db.get<{
        approval_id: number;
        request_id: number;
        department_id: number;
      }>(
        `SELECT ca.*, d.department_name, d.department_code, rev.full_name AS reviewed_by_name
         FROM clearance_approvals ca
         JOIN departments d ON d.department_id = ca.department_id
         LEFT JOIN users rev ON rev.user_id = ca.reviewed_by
         WHERE ca.approval_id = ?`,
        [approvalId]
      );

      if (!approval) {
        res.status(404).json({ message: 'Clearance approval task not found.' });
        return;
      }

      if (Number(approval.department_id) !== user.department_id) {
        res.status(403).json({
          message:
            'Forbidden: You are not authorised to view requests belonging to another department.',
        });
        return;
      }

      const [detail, requirements] = await Promise.all([
        fetchSingleRequestDetail(db, Number(approval.request_id)),
        db.all(
          `SELECT * FROM clearance_requirements
           WHERE department_id = ? AND is_active = 1
           ORDER BY requirement_id ASC`,
          [approval.department_id]
        ),
      ]);

      res.json({
        approval,
        request: detail,
        unit_requirements: requirements,
      });
    })
  );

  router.post(
    '/staff/requests/:approvalId/review',
    requireAuth,
    requireRole('departmental_staff', 'department_head'),
    ah(async (req: AuthedRequest, res: Response) => {
      const approvalId = Number(req.params.approvalId);
      const user = req.authUser!;
      const decision = String(req.body?.decision ?? '').trim();
      const remarks = String(req.body?.remarks ?? '').trim();

      if (!['approved', 'rejected', 'correction_required'].includes(decision)) {
        res.status(422).json({
          message: 'Decision must be approved, rejected, or correction_required.',
        });
        return;
      }

      if ((decision === 'rejected' || decision === 'correction_required') && remarks.length < 5) {
        res.status(422).json({
          message:
            decision === 'rejected'
              ? 'A clear reason (minimum 5 characters) is mandatory when rejecting a clearance request.'
              : 'Please specify the required corrections (minimum 5 characters).',
        });
        return;
      }

      const approval = await db.get<{
        approval_id: number;
        request_id: number;
        department_id: number;
        department_name: string;
        reference_code: string;
        clearance_type: string;
        student_user_id: number;
        student_email: string;
        student_name: string;
        decision: string;
      }>(
        `SELECT ca.*, d.department_name, cr.reference_code, cr.clearance_type,
                s.user_id AS student_user_id, u.email AS student_email, u.full_name AS student_name
         FROM clearance_approvals ca
         JOIN departments d ON d.department_id = ca.department_id
         JOIN clearance_requests cr ON cr.request_id = ca.request_id
         JOIN students s ON s.student_id = cr.student_id
         JOIN users u ON u.user_id = s.user_id
         WHERE ca.approval_id = ?`,
        [approvalId]
      );

      if (!approval) {
        res.status(404).json({ message: 'Clearance approval task not found.' });
        return;
      }

      if (Number(approval.department_id) !== user.department_id) {
        res.status(403).json({
          message:
            'Forbidden: Staff members cannot approve, reject, or modify clearance tasks for another department.',
        });
        return;
      }

      const ts = nowUtc();
      const nextOverall = await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE clearance_approvals
           SET decision = ?,
               reviewed_by = ?,
               remarks = ?,
               reviewed_at = ?,
               updated_at = ?
           WHERE approval_id = ?`,
          [decision, user.user_id, remarks || null, ts, ts, approvalId]
        );

        const computedOverall = await recalculateOverallStatus(tx, Number(approval.request_id));

        const notifMeta: Record<string, { title: string; type: 'success' | 'warning' | 'error' }> =
          {
            approved: {
              title: `${approval.department_name} Approved Your Request`,
              type: 'success',
            },
            correction_required: {
              title: `Correction Requested by ${approval.department_name}`,
              type: 'warning',
            },
            rejected: {
              title: `Clearance Rejected by ${approval.department_name}`,
              type: 'error',
            },
          };

        const meta = notifMeta[decision];
        await createNotification(tx, {
          userId: Number(approval.student_user_id),
          requestId: Number(approval.request_id),
          title: meta.title,
          message: remarks
            ? `${approval.reference_code}: ${remarks}`
            : `${approval.reference_code} was marked as ${decision.replace('_', ' ')} by ${approval.department_name}.`,
          type: meta.type,
        });

        if (computedOverall === 'approved') {
          await createNotification(tx, {
            userId: Number(approval.student_user_id),
            requestId: Number(approval.request_id),
            title: 'Final Clearance Approved',
            message: `All required university units have approved ${approval.reference_code}. Your printable clearance summary is now available.`,
            type: 'success',
          });
        }

        await createAuditLog(tx, {
          actorUserId: user.user_id,
          actorName: user.full_name,
          actorRole: user.role_name,
          action:
            decision === 'approved'
              ? 'APPROVAL_DECISION'
              : decision === 'rejected'
                ? 'APPROVAL_REJECTED'
                : 'CORRECTION_REQUESTED',
          targetType: 'clearance_approval',
          targetId: approvalId,
          details: `${approval.department_name} marked ${approval.reference_code} as ${decision}${remarks ? ` — "${remarks}"` : ''}. Overall status: ${computedOverall}.`,
        });

        return computedOverall;
      });

      const settings = await getInstitutionSettings(db);
      const emailDecisionMap: Record<
        string,
        { label: string; tone: 'success' | 'warning' | 'error'; verb: string }
      > = {
        approved: { label: 'Unit Approved', tone: 'success', verb: 'approved' },
        correction_required: {
          label: 'Correction Required',
          tone: 'warning',
          verb: 'requested corrections on',
        },
        rejected: { label: 'Unit Rejected', tone: 'error', verb: 'rejected' },
      };
      const emailMeta = emailDecisionMap[decision];

      dispatchEmailInBackground(
        {
          toEmail: approval.student_email,
          toName: approval.student_name,
          subject: `[${settings.institution_short}] ${approval.department_name}: ${emailMeta.label} (${approval.reference_code})`,
          heading: `${approval.department_name} ${decision === 'approved' ? 'Approved' : decision === 'rejected' ? 'Rejected' : 'Requested Corrections on'} Your Clearance`,
          bodyText: remarks
            ? `${approval.department_name} has ${emailMeta.verb} your clearance application (${approval.reference_code}). Reviewer remarks: "${remarks}"`
            : `${approval.department_name} has ${emailMeta.verb} your clearance application (${approval.reference_code}).`,
          referenceCode: approval.reference_code,
          statusLabel: emailMeta.label,
          statusTone: emailMeta.tone,
          details: [
            { label: 'Reviewing Unit', value: approval.department_name },
            { label: 'Clearance Type', value: approval.clearance_type },
            { label: 'Overall Status', value: nextOverall.replace('_', ' ').toUpperCase() },
            ...(remarks ? [{ label: 'Reviewer Remarks', value: remarks }] : []),
          ],
          ctaLabel:
            decision === 'correction_required' ? 'Submit Corrections' : 'View Clearance Progress',
          institutionName: settings.institution_name,
        },
        { forceSkip: emailForceSkip }
      );

      if (nextOverall === 'approved') {
        dispatchEmailInBackground(
          {
            toEmail: approval.student_email,
            toName: approval.student_name,
            subject: `[${settings.institution_short}] Final Clearance Approved — Certificate Ready (${approval.reference_code})`,
            heading: 'Final University Clearance Approved',
            bodyText: `Congratulations! All required departments and administrative units have approved your clearance request (${approval.reference_code}). You may now download or print your official clearance summary certificate from the portal.`,
            referenceCode: approval.reference_code,
            statusLabel: 'Final Clearance Approved',
            statusTone: 'success',
            details: [
              { label: 'Clearance Type', value: approval.clearance_type },
              { label: 'Overall Status', value: 'APPROVED' },
            ],
            ctaLabel: 'Print Clearance Certificate',
            institutionName: settings.institution_name,
          },
          { forceSkip: emailForceSkip }
        );
      }

      res.json({
        message: `Clearance task marked as ${decision.replace('_', ' ')}.`,
        overall_status: nextOverall,
        request: await fetchSingleRequestDetail(db, Number(approval.request_id)),
      });
    })
  );

  // ---------------------------------------------------------------------------
  // Administrator Endpoints
  // ---------------------------------------------------------------------------
  router.get(
    '/admin/dashboard',
    requireAuth,
    requireRole('admin'),
    ah(async (_req: AuthedRequest, res: Response) => {
      const [userCounts, requestCounts, unitBreakdown, recentLogs] = await Promise.all([
        db.get<Record<string, number>>(
          `SELECT
             COUNT(*) AS total_users,
             SUM(CASE WHEN u.account_status = 'active' THEN 1 ELSE 0 END) AS active_users,
             SUM(CASE WHEN r.role_name = 'student' THEN 1 ELSE 0 END) AS total_students,
             SUM(CASE WHEN r.role_name IN ('departmental_staff', 'department_head') THEN 1 ELSE 0 END) AS total_staff
           FROM users u
           JOIN roles r ON r.role_id = u.role_id`
        ),
        db.get<Record<string, number>>(
          `SELECT
             COUNT(*) AS total_requests,
             SUM(CASE WHEN overall_status = 'pending' THEN 1 ELSE 0 END) AS pending,
             SUM(CASE WHEN overall_status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress,
             SUM(CASE WHEN overall_status = 'correction_required' THEN 1 ELSE 0 END) AS correction_required,
             SUM(CASE WHEN overall_status = 'approved' THEN 1 ELSE 0 END) AS approved,
             SUM(CASE WHEN overall_status = 'rejected' THEN 1 ELSE 0 END) AS rejected
           FROM clearance_requests`
        ),
        db.all(
          `SELECT
             d.department_id, d.department_name, d.department_code, d.unit_type,
             COUNT(ca.approval_id) AS total_tasks,
             SUM(CASE WHEN ca.decision = 'pending' THEN 1 ELSE 0 END) AS pending_tasks,
             SUM(CASE WHEN ca.decision = 'approved' THEN 1 ELSE 0 END) AS approved_tasks,
             SUM(CASE WHEN ca.decision = 'rejected' THEN 1 ELSE 0 END) AS rejected_tasks,
             SUM(CASE WHEN ca.decision = 'correction_required' THEN 1 ELSE 0 END) AS correction_tasks
           FROM departments d
           LEFT JOIN clearance_approvals ca ON ca.department_id = d.department_id
           WHERE d.is_active = 1
           GROUP BY d.department_id, d.department_name, d.department_code, d.unit_type
           ORDER BY pending_tasks DESC, d.department_name ASC`
        ),
        db.all('SELECT * FROM audit_logs ORDER BY created_at DESC, audit_id DESC LIMIT 12'),
      ]);

      res.json({
        user_counts: userCounts ?? {},
        request_counts: requestCounts ?? {},
        unit_breakdown: unitBreakdown,
        recent_audit_logs: recentLogs,
      });
    })
  );

  router.get(
    '/admin/roles',
    requireAuth,
    requireRole('admin'),
    ah(async (_req: AuthedRequest, res: Response) => {
      const roles = await db.all('SELECT * FROM roles ORDER BY role_id ASC');
      res.json({ roles });
    })
  );

  router.get(
    '/admin/users',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const q = String(req.query.q ?? '').trim().toLowerCase();
      const roleFilter = String(req.query.role ?? 'all').trim();
      const statusFilter = String(req.query.status ?? 'all').trim();

      let sql = `
        SELECT
          u.user_id, u.role_id, u.department_id, u.full_name, u.email, u.account_status, u.last_login_at, u.created_at,
          r.role_name, r.display_name AS role_display_name,
          d.department_name, d.department_code,
          s.student_id, s.matric_number, s.faculty, s.programme, s.level
        FROM users u
        JOIN roles r ON r.role_id = u.role_id
        LEFT JOIN departments d ON d.department_id = u.department_id
        LEFT JOIN students s ON s.user_id = u.user_id
        WHERE 1 = 1
      `;
      const params: string[] = [];

      if (roleFilter !== 'all') {
        sql += ' AND r.role_name = ?';
        params.push(roleFilter);
      }
      if (statusFilter !== 'all') {
        sql += ' AND u.account_status = ?';
        params.push(statusFilter);
      }
      if (q) {
        sql +=
          " AND (LOWER(u.full_name) LIKE ? OR LOWER(u.email) LIKE ? OR LOWER(COALESCE(s.matric_number, '')) LIKE ?)";
        const like = `%${q}%`;
        params.push(like, like, like);
      }

      sql += ' ORDER BY u.created_at DESC, u.user_id DESC';
      const users = await db.all(sql, params);
      res.json({ users });
    })
  );

  router.post(
    '/admin/users',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const {
        full_name,
        email,
        password,
        role_id,
        department_id,
        account_status,
        matric_number,
        faculty,
        programme,
        level,
      } = req.body ?? {};

      const cleanEmail = String(email ?? '').trim().toLowerCase();
      if (!full_name || String(full_name).trim().length < 3 || !cleanEmail) {
        res.status(422).json({ message: 'Valid full name and email are required.' });
        return;
      }
      if (!password || String(password).length < 8) {
        res.status(422).json({ message: 'Password must be at least 8 characters.' });
        return;
      }

      const role = await db.get<{ role_id: number; role_name: string; display_name: string }>(
        'SELECT role_id, role_name, display_name FROM roles WHERE role_id = ?',
        [Number(role_id)]
      );
      if (!role) {
        res.status(422).json({ message: 'Invalid role selected.' });
        return;
      }

      if (await db.get('SELECT user_id FROM users WHERE email = ?', [cleanEmail])) {
        res.status(422).json({ message: 'Email address is already in use.' });
        return;
      }

      const deptIdVal = department_id ? Number(department_id) : null;
      const assignedDept = deptIdVal
        ? await db.get<{ department_id: number; department_name: string }>(
            'SELECT department_id, department_name FROM departments WHERE department_id = ?',
            [deptIdVal]
          )
        : null;

      if (
        (role.role_name === 'departmental_staff' ||
          role.role_name === 'department_head' ||
          role.role_name === 'student') &&
        !assignedDept
      ) {
        res.status(422).json({ message: 'Department / unit assignment is required for this role.' });
        return;
      }

      const cleanMatric = matric_number ? String(matric_number).trim().toUpperCase() : '';
      if (role.role_name === 'student') {
        if (!cleanMatric || !faculty || !programme || !level) {
          res.status(422).json({
            message:
              'Matriculation number, faculty, programme, and level are required when creating a student.',
          });
          return;
        }
        if (
          await db.get('SELECT student_id FROM students WHERE matric_number = ?', [cleanMatric])
        ) {
          res.status(422).json({ message: 'Matriculation number already exists.' });
          return;
        }
      }

      const plainPassword = String(password);
      const cleanName = String(full_name).trim();
      const pwHash = hashPassword(plainPassword);
      const statusVal = account_status === 'inactive' ? 'inactive' : 'active';
      const ts = nowUtc();

      const newUserId = await db.transaction(async (tx) => {
        const insertedUser = await tx.run(
          `INSERT INTO users (role_id, department_id, full_name, email, password_hash, account_status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [role.role_id, deptIdVal, cleanName, cleanEmail, pwHash, statusVal, ts, ts]
        );
        const createdId = insertedUser.insertId;

        if (role.role_name === 'student') {
          await tx.run(
            `INSERT INTO students (user_id, department_id, matric_number, faculty, programme, level, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              createdId,
              deptIdVal!,
              cleanMatric,
              String(faculty).trim(),
              String(programme).trim(),
              String(level).trim(),
              ts,
              ts,
            ]
          );
        }

        await createNotification(tx, {
          userId: createdId,
          title: 'Security Reminder: Change Your Password',
          message:
            'Your account was created by a system administrator with a temporary password. Please open Account Settings and change your password immediately.',
          type: 'warning',
        });

        await createAuditLog(tx, {
          actorUserId: req.authUser!.user_id,
          actorName: req.authUser!.full_name,
          actorRole: req.authUser!.role_name,
          action: 'ADMIN_USER_CREATED',
          targetType: 'user',
          targetId: createdId,
          details: `Created user ${cleanEmail} with role ${role.role_name}.`,
        });

        return createdId;
      });

      const settings = await getInstitutionSettings(db);
      const emailConfigured = isSmtpConfigured();
      dispatchEmailInBackground(
        {
          toEmail: cleanEmail,
          toName: cleanName,
          subject: `[${settings.institution_short}] Your UniClear Account Credentials`,
          heading: 'Your Portal Account Has Been Created',
          bodyText:
            'A system administrator has created your UniClear Clearance Portal account. Sign in with the credentials below, and please change your password immediately under Account Settings once signed in.',
          statusLabel: 'Action Required: Change Password',
          statusTone: 'warning',
          details: [
            { label: 'Login Email', value: cleanEmail },
            { label: 'Temporary Password', value: plainPassword },
            { label: 'Assigned Role', value: role.display_name },
            ...(assignedDept
              ? [{ label: 'Department / Unit', value: assignedDept.department_name }]
              : []),
            ...(role.role_name === 'student'
              ? [{ label: 'Matriculation Number', value: cleanMatric }]
              : []),
            { label: 'Account Status', value: statusVal.toUpperCase() },
            {
              label: 'Security Notice',
              value: 'Sign in and change your password immediately in Account Settings.',
            },
          ],
          ctaLabel: 'Sign In to Portal',
          institutionName: settings.institution_name,
        },
        { forceSkip: emailForceSkip }
      );

      res.status(201).json({
        message: emailConfigured
          ? 'User account created and credentials email queued.'
          : 'User account created successfully.',
        email_queued: emailConfigured,
        user_id: newUserId,
      });
    })
  );

  router.put(
    '/admin/users/:id',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const targetId = Number(req.params.id);
      const existing = await db.get<{
        user_id: number;
        email: string;
        role_id: number;
        department_id: number | null;
      }>('SELECT * FROM users WHERE user_id = ?', [targetId]);

      if (!existing) {
        res.status(404).json({ message: 'User not found.' });
        return;
      }

      const { full_name, email, role_id, department_id, account_status, password } =
        req.body ?? {};
      const nextEmail = email ? String(email).trim().toLowerCase() : existing.email;
      const emailConflict = await db.get(
        'SELECT user_id FROM users WHERE email = ? AND user_id != ?',
        [nextEmail, targetId]
      );
      if (emailConflict) {
        res.status(422).json({ message: 'Email is already assigned to another user.' });
        return;
      }

      const nextRoleId = role_id ? Number(role_id) : existing.role_id;
      const role = await db.get<{ role_name: string }>(
        'SELECT role_name FROM roles WHERE role_id = ?',
        [nextRoleId]
      );
      if (!role) {
        res.status(422).json({ message: 'Invalid role selected.' });
        return;
      }

      const nextDeptId =
        department_id === null || department_id === ''
          ? null
          : Number(department_id ?? existing.department_id);
      const nextStatus = account_status === 'inactive' ? 'inactive' : 'active';

      if (targetId === req.authUser!.user_id && nextStatus === 'inactive') {
        res
          .status(422)
          .json({ message: 'Administrators cannot deactivate their own active account.' });
        return;
      }

      const ts = nowUtc();
      await db.run(
        `UPDATE users
         SET full_name = COALESCE(?, full_name),
             email = ?,
             role_id = ?,
             department_id = ?,
             account_status = ?,
             updated_at = ?
         WHERE user_id = ?`,
        [
          full_name ? String(full_name).trim() : null,
          nextEmail,
          nextRoleId,
          nextDeptId,
          nextStatus,
          ts,
          targetId,
        ]
      );

      if (password && String(password).length >= 8) {
        await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE user_id = ?', [
          hashPassword(String(password)),
          ts,
          targetId,
        ]);
      }

      if (nextStatus === 'inactive') {
        await revokeAllUserTokens(db, targetId);
      }

      await createAuditLog(db, {
        actorUserId: req.authUser!.user_id,
        actorName: req.authUser!.full_name,
        actorRole: req.authUser!.role_name,
        action: 'ADMIN_USER_UPDATED',
        targetType: 'user',
        targetId,
        details: `Updated user ${nextEmail} (role: ${role.role_name}, status: ${nextStatus}).`,
      });

      res.json({ message: 'User account updated.' });
    })
  );

  router.patch(
    '/admin/users/:id/status',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const targetId = Number(req.params.id);
      const status = String(req.body?.account_status ?? '').trim();

      if (!['active', 'inactive'].includes(status)) {
        res.status(422).json({ message: 'account_status must be active or inactive.' });
        return;
      }
      if (targetId === req.authUser!.user_id && status === 'inactive') {
        res
          .status(422)
          .json({ message: 'You cannot deactivate your own administrator account.' });
        return;
      }

      const target = await db.get<{ email: string }>('SELECT email FROM users WHERE user_id = ?', [
        targetId,
      ]);
      if (!target) {
        res.status(404).json({ message: 'User not found.' });
        return;
      }

      await db.run('UPDATE users SET account_status = ?, updated_at = ? WHERE user_id = ?', [
        status,
        nowUtc(),
        targetId,
      ]);

      if (status === 'inactive') {
        await revokeAllUserTokens(db, targetId);
      }

      await createAuditLog(db, {
        actorUserId: req.authUser!.user_id,
        actorName: req.authUser!.full_name,
        actorRole: req.authUser!.role_name,
        action: status === 'active' ? 'USER_ACTIVATED' : 'USER_DEACTIVATED',
        targetType: 'user',
        targetId,
        details: `Set account status of ${target.email} to ${status}.`,
      });

      res.json({ message: `Account ${status === 'active' ? 'activated' : 'deactivated'}.` });
    })
  );

  // Departments & Clearance Units CRUD
  router.get(
    '/admin/departments',
    requireAuth,
    requireRole('admin'),
    ah(async (_req: AuthedRequest, res: Response) => {
      const departments = await db.all(
        `SELECT d.*,
           (SELECT COUNT(*) FROM users u WHERE u.department_id = d.department_id) AS staff_or_student_count
         FROM departments d
         ORDER BY d.unit_type ASC, d.department_name ASC`
      );
      res.json({ departments });
    })
  );

  router.post(
    '/admin/departments',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const {
        department_name,
        department_code,
        unit_type,
        faculty,
        is_clearance_unit,
        location,
        description,
      } = req.body ?? {};

      if (
        !department_name ||
        !department_code ||
        !location ||
        !['academic', 'administrative'].includes(unit_type)
      ) {
        res.status(422).json({
          message:
            'Department name, code, unit_type (academic|administrative), and location are required.',
        });
        return;
      }

      const cleanCode = String(department_code).trim().toUpperCase();
      const dup = await db.get(
        'SELECT department_id FROM departments WHERE department_name = ? OR department_code = ?',
        [String(department_name).trim(), cleanCode]
      );
      if (dup) {
        res.status(422).json({ message: 'Department name or code already exists.' });
        return;
      }

      const ts = nowUtc();
      const inserted = await db.run(
        `INSERT INTO departments
         (department_name, department_code, unit_type, faculty, is_clearance_unit, is_active, location, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
        [
          String(department_name).trim(),
          cleanCode,
          unit_type,
          faculty ? String(faculty).trim() : null,
          is_clearance_unit ? 1 : 0,
          String(location).trim(),
          description ? String(description).trim() : null,
          ts,
          ts,
        ]
      );

      await createAuditLog(db, {
        actorUserId: req.authUser!.user_id,
        actorName: req.authUser!.full_name,
        actorRole: req.authUser!.role_name,
        action: 'DEPARTMENT_CREATED',
        targetType: 'department',
        targetId: inserted.insertId,
        details: `Created ${unit_type} unit ${department_name} (${cleanCode}).`,
      });

      res.status(201).json({
        message: 'Department / unit created.',
        department_id: inserted.insertId,
      });
    })
  );

  router.put(
    '/admin/departments/:id',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const deptId = Number(req.params.id);
      const existing = await db.get('SELECT * FROM departments WHERE department_id = ?', [deptId]);
      if (!existing) {
        res.status(404).json({ message: 'Department not found.' });
        return;
      }

      const {
        department_name,
        department_code,
        unit_type,
        faculty,
        is_clearance_unit,
        is_active,
        location,
        description,
      } = req.body ?? {};

      await db.run(
        `UPDATE departments
         SET department_name = COALESCE(?, department_name),
             department_code = COALESCE(?, department_code),
             unit_type = COALESCE(?, unit_type),
             faculty = ?,
             is_clearance_unit = COALESCE(?, is_clearance_unit),
             is_active = COALESCE(?, is_active),
             location = COALESCE(?, location),
             description = ?,
             updated_at = ?
         WHERE department_id = ?`,
        [
          department_name ? String(department_name).trim() : null,
          department_code ? String(department_code).trim().toUpperCase() : null,
          unit_type ?? null,
          faculty ? String(faculty).trim() : null,
          typeof is_clearance_unit === 'boolean' || typeof is_clearance_unit === 'number'
            ? is_clearance_unit
              ? 1
              : 0
            : null,
          typeof is_active === 'boolean' || typeof is_active === 'number'
            ? is_active
              ? 1
              : 0
            : null,
          location ? String(location).trim() : null,
          description ? String(description).trim() : null,
          nowUtc(),
          deptId,
        ]
      );

      await createAuditLog(db, {
        actorUserId: req.authUser!.user_id,
        actorName: req.authUser!.full_name,
        actorRole: req.authUser!.role_name,
        action: 'DEPARTMENT_UPDATED',
        targetType: 'department',
        targetId: deptId,
        details: `Updated department #${deptId}.`,
      });

      res.json({ message: 'Department updated successfully.' });
    })
  );

  // Clearance Requirements CRUD
  router.get(
    '/admin/requirements',
    requireAuth,
    requireRole('admin'),
    ah(async (_req: AuthedRequest, res: Response) => {
      const requirements = await db.all(
        `SELECT r.*, d.department_name, d.department_code, d.unit_type
         FROM clearance_requirements r
         JOIN departments d ON d.department_id = r.department_id
         ORDER BY d.department_name ASC, r.requirement_id ASC`
      );
      res.json({ requirements });
    })
  );

  router.post(
    '/admin/requirements',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const { department_id, title, description, clearance_type, requires_document, is_mandatory } =
        req.body ?? {};
      if (!department_id || !title || !description) {
        res.status(422).json({ message: 'Department, title, and description are required.' });
        return;
      }

      const ts = nowUtc();
      const inserted = await db.run(
        `INSERT INTO clearance_requirements
         (department_id, title, description, clearance_type, requires_document, is_mandatory, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [
          Number(department_id),
          String(title).trim(),
          String(description).trim(),
          String(clearance_type || 'All').trim(),
          requires_document ? 1 : 0,
          is_mandatory === false ? 0 : 1,
          ts,
          ts,
        ]
      );

      await createAuditLog(db, {
        actorUserId: req.authUser!.user_id,
        actorName: req.authUser!.full_name,
        actorRole: req.authUser!.role_name,
        action: 'REQUIREMENT_CREATED',
        targetType: 'clearance_requirement',
        targetId: inserted.insertId,
        details: `Added clearance requirement "${title}" for department #${department_id}.`,
      });

      res.status(201).json({
        message: 'Clearance requirement created.',
        requirement_id: inserted.insertId,
      });
    })
  );

  router.put(
    '/admin/requirements/:id',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const reqId = Number(req.params.id);
      const existing = await db.get(
        'SELECT * FROM clearance_requirements WHERE requirement_id = ?',
        [reqId]
      );
      if (!existing) {
        res.status(404).json({ message: 'Requirement not found.' });
        return;
      }

      const {
        department_id,
        title,
        description,
        clearance_type,
        requires_document,
        is_mandatory,
        is_active,
      } = req.body ?? {};

      await db.run(
        `UPDATE clearance_requirements
         SET department_id = COALESCE(?, department_id),
             title = COALESCE(?, title),
             description = COALESCE(?, description),
             clearance_type = COALESCE(?, clearance_type),
             requires_document = COALESCE(?, requires_document),
             is_mandatory = COALESCE(?, is_mandatory),
             is_active = COALESCE(?, is_active),
             updated_at = ?
         WHERE requirement_id = ?`,
        [
          department_id ? Number(department_id) : null,
          title ? String(title).trim() : null,
          description ? String(description).trim() : null,
          clearance_type ? String(clearance_type).trim() : null,
          typeof requires_document === 'boolean' || typeof requires_document === 'number'
            ? requires_document
              ? 1
              : 0
            : null,
          typeof is_mandatory === 'boolean' || typeof is_mandatory === 'number'
            ? is_mandatory
              ? 1
              : 0
            : null,
          typeof is_active === 'boolean' || typeof is_active === 'number'
            ? is_active
              ? 1
              : 0
            : null,
          nowUtc(),
          reqId,
        ]
      );

      res.json({ message: 'Clearance requirement updated.' });
    })
  );

  router.delete(
    '/admin/requirements/:id',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const reqId = Number(req.params.id);
      await db.run('DELETE FROM clearance_requirements WHERE requirement_id = ?', [reqId]);
      res.json({ message: 'Clearance requirement deleted.' });
    })
  );

  // Clearance Sessions CRUD
  router.get(
    '/admin/sessions',
    requireAuth,
    requireRole('admin'),
    ah(async (_req: AuthedRequest, res: Response) => {
      const sessions = await db.all('SELECT * FROM clearance_sessions ORDER BY session_id DESC');
      res.json({ sessions });
    })
  );

  router.post(
    '/admin/sessions',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const { session_name, starts_at, ends_at, is_active } = req.body ?? {};
      if (!session_name || String(session_name).trim().length < 4) {
        res.status(422).json({ message: 'Session name is required.' });
        return;
      }
      const cleanName = String(session_name).trim();
      if (
        await db.get('SELECT session_id FROM clearance_sessions WHERE session_name = ?', [cleanName])
      ) {
        res.status(422).json({ message: 'Session already exists.' });
        return;
      }
      const ts = nowUtc();
      const inserted = await db.run(
        'INSERT INTO clearance_sessions (session_name, is_active, starts_at, ends_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [cleanName, is_active === false ? 0 : 1, starts_at || null, ends_at || null, ts, ts]
      );
      res.status(201).json({
        message: 'Academic session created.',
        session_id: inserted.insertId,
      });
    })
  );

  router.patch(
    '/admin/sessions/:id',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const sessionId = Number(req.params.id);
      const isActive = req.body?.is_active ? 1 : 0;
      await db.run(
        'UPDATE clearance_sessions SET is_active = ?, updated_at = ? WHERE session_id = ?',
        [isActive, nowUtc(), sessionId]
      );
      res.json({ message: 'Academic session status updated.' });
    })
  );

  // Admin: Institution-wide Clearance Requests Monitor
  router.get(
    '/admin/requests',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const q = String(req.query.q ?? '').trim().toLowerCase();
      const status = String(req.query.status ?? 'all').trim();
      const sessionId = String(req.query.session_id ?? 'all').trim();

      let sql = `
        SELECT
          cr.*, cs.session_name,
          s.matric_number, s.faculty, s.programme, s.level,
          u.full_name AS student_name, u.email AS student_email,
          d.department_name AS student_department
        FROM clearance_requests cr
        JOIN clearance_sessions cs ON cs.session_id = cr.session_id
        JOIN students s ON s.student_id = cr.student_id
        JOIN users u ON u.user_id = s.user_id
        JOIN departments d ON d.department_id = s.department_id
        WHERE 1 = 1
      `;
      const params: Array<string | number> = [];

      if (status !== 'all') {
        sql += ' AND cr.overall_status = ?';
        params.push(status);
      }
      if (sessionId !== 'all' && !Number.isNaN(Number(sessionId))) {
        sql += ' AND cr.session_id = ?';
        params.push(Number(sessionId));
      }
      if (q) {
        sql +=
          ' AND (LOWER(u.full_name) LIKE ? OR LOWER(s.matric_number) LIKE ? OR LOWER(cr.reference_code) LIKE ?)';
        const like = `%${q}%`;
        params.push(like, like, like);
      }

      sql += ' ORDER BY cr.submitted_at DESC, cr.request_id DESC';
      const requests = await db.all<Record<string, unknown>>(sql, params);

      const enriched = await Promise.all(
        requests.map(async (item) => {
          const approvals = await fetchRequestApprovals(db, Number(item.request_id));
          return {
            ...item,
            approvals,
            ...summarizeApprovalCounts(approvals),
          };
        })
      );

      res.json({ requests: enriched });
    })
  );

  router.get(
    '/admin/requests/:id',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const detail = await fetchSingleRequestDetail(db, Number(req.params.id));
      if (!detail) {
        res.status(404).json({ message: 'Clearance request not found.' });
        return;
      }
      res.json({ request: detail });
    })
  );

  // Admin: Audit Logs
  router.get(
    '/admin/audit-logs',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const q = String(req.query.q ?? '').trim().toLowerCase();
      const action = String(req.query.action ?? 'all').trim();

      let sql = 'SELECT * FROM audit_logs WHERE 1 = 1';
      const params: string[] = [];

      if (action !== 'all') {
        sql += ' AND action = ?';
        params.push(action);
      }
      if (q) {
        sql += ' AND (LOWER(actor_name) LIKE ? OR LOWER(details) LIKE ? OR LOWER(action) LIKE ?)';
        const like = `%${q}%`;
        params.push(like, like, like);
      }
      sql += ' ORDER BY created_at DESC, audit_id DESC LIMIT 200';

      const logs = await db.all(sql, params);
      res.json({ logs });
    })
  );

  // Admin: Reports & CSV Export
  router.get(
    '/admin/reports/summary',
    requireAuth,
    requireRole('admin'),
    ah(async (_req: AuthedRequest, res: Response) => {
      const [byStatus, bySession, byDepartment, byFaculty] = await Promise.all([
        db.all(
          `SELECT overall_status, COUNT(*) AS count
           FROM clearance_requests
           GROUP BY overall_status`
        ),
        db.all(
          `SELECT cs.session_name,
             COUNT(cr.request_id) AS total,
             SUM(CASE WHEN cr.overall_status = 'approved' THEN 1 ELSE 0 END) AS approved,
             SUM(CASE WHEN cr.overall_status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
             SUM(CASE WHEN cr.overall_status IN ('pending', 'in_progress', 'correction_required') THEN 1 ELSE 0 END) AS open_requests
           FROM clearance_sessions cs
           LEFT JOIN clearance_requests cr ON cr.session_id = cs.session_id
           GROUP BY cs.session_id, cs.session_name
           ORDER BY cs.session_id DESC`
        ),
        db.all(
          `SELECT d.department_name, d.department_code, d.unit_type,
             COUNT(ca.approval_id) AS total,
             SUM(CASE WHEN ca.decision = 'pending' THEN 1 ELSE 0 END) AS pending,
             SUM(CASE WHEN ca.decision = 'approved' THEN 1 ELSE 0 END) AS approved,
             SUM(CASE WHEN ca.decision = 'rejected' THEN 1 ELSE 0 END) AS rejected,
             SUM(CASE WHEN ca.decision = 'correction_required' THEN 1 ELSE 0 END) AS correction_required
           FROM departments d
           LEFT JOIN clearance_approvals ca ON ca.department_id = d.department_id
           WHERE d.is_active = 1
           GROUP BY d.department_id, d.department_name, d.department_code, d.unit_type
           ORDER BY d.unit_type ASC, d.department_name ASC`
        ),
        db.all(
          `SELECT s.faculty,
             COUNT(cr.request_id) AS total_requests,
             SUM(CASE WHEN cr.overall_status = 'approved' THEN 1 ELSE 0 END) AS approved,
             SUM(CASE WHEN cr.overall_status = 'rejected' THEN 1 ELSE 0 END) AS rejected
           FROM students s
           LEFT JOIN clearance_requests cr ON cr.student_id = s.student_id
           GROUP BY s.faculty`
        ),
      ]);

      res.json({
        by_status: byStatus,
        by_session: bySession,
        by_department: byDepartment,
        by_faculty: byFaculty,
      });
    })
  );

  router.get(
    '/admin/reports/export',
    requireAuth,
    requireRole('admin'),
    ah(async (_req: AuthedRequest, res: Response) => {
      const rows = await db.all<Record<string, unknown>>(
        `SELECT
           cr.reference_code,
           u.full_name AS student_name,
           s.matric_number,
           s.faculty,
           d.department_name,
           s.programme,
           s.level,
           cs.session_name,
           cr.clearance_type,
           cr.overall_status,
           cr.submitted_at,
           cr.completed_at
         FROM clearance_requests cr
         JOIN students s ON s.student_id = cr.student_id
         JOIN users u ON u.user_id = s.user_id
         JOIN departments d ON d.department_id = s.department_id
         JOIN clearance_sessions cs ON cs.session_id = cr.session_id
         ORDER BY cr.submitted_at DESC`
      );

      const headers = [
        'Reference Code',
        'Student Name',
        'Matric Number',
        'Faculty',
        'Department',
        'Programme',
        'Level',
        'Session',
        'Clearance Type',
        'Overall Status',
        'Submitted At',
        'Completed At',
      ];
      const csvLines = [headers.join(',')];
      for (const r of rows) {
        csvLines.push(
          [
            r.reference_code,
            r.student_name,
            r.matric_number,
            r.faculty,
            r.department_name,
            r.programme,
            r.level,
            r.session_name,
            r.clearance_type,
            r.overall_status,
            r.submitted_at,
            r.completed_at ?? '',
          ]
            .map(formatCsvCell)
            .join(',')
        );
      }

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="clearance_report.csv"');
      res.send(csvLines.join('\n'));
    })
  );

  // Admin: Institution Adaptation Settings
  router.get(
    '/admin/settings',
    requireAuth,
    requireRole('admin'),
    ah(async (_req: AuthedRequest, res: Response) => {
      res.json({ settings: await getInstitutionSettings(db) });
    })
  );

  router.put(
    '/admin/settings',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const allowedKeys = [
        'institution_name',
        'institution_short',
        'institution_address',
        'registrar_name',
        'clearance_portal_title',
      ];
      for (const key of allowedKeys) {
        if (req.body?.[key] !== undefined && String(req.body[key]).trim() !== '') {
          await upsertSystemSetting(db, key, String(req.body[key]).trim());
        }
      }

      await createAuditLog(db, {
        actorUserId: req.authUser!.user_id,
        actorName: req.authUser!.full_name,
        actorRole: req.authUser!.role_name,
        action: 'INSTITUTION_SETTINGS_UPDATED',
        targetType: 'system_settings',
        details: 'Updated university branding/configuration settings.',
      });

      res.json({
        message: 'Institution settings updated.',
        settings: await getInstitutionSettings(db),
      });
    })
  );

  // Admin: System Verification & Benchmark Runner
  router.post(
    '/admin/tests/run',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const requestedSuite = String(req.body?.suite ?? 'all').trim();
      const allowedSuites = new Set(['unit', 'integration', 'performance', 'all']);
      if (!allowedSuites.has(requestedSuite)) {
        res.status(422).json({
          message:
            "Invalid test suite selector. Allowed values: 'unit', 'integration', 'performance', or 'all'.",
        });
        return;
      }

      if (testExecutionInProgress) {
        res.status(409).json({
          message: 'A verification suite is already running. Please wait for completion.',
        });
        return;
      }

      testExecutionInProgress = true;
      try {
        const reports: SuiteExecutionReport[] = [];
        if (requestedSuite === 'unit' || requestedSuite === 'all') {
          reports.push(await runUnitSuite());
        }
        if (requestedSuite === 'integration' || requestedSuite === 'all') {
          reports.push(await runIntegrationSuite());
        }
        if (requestedSuite === 'performance' || requestedSuite === 'all') {
          reports.push(await runPerformanceSuite());
        }

        const totalTests = reports.reduce((acc, r) => acc + r.total, 0);
        const totalPassed = reports.reduce((acc, r) => acc + r.passed, 0);
        const totalFailed = reports.reduce((acc, r) => acc + r.failed, 0);
        const totalDurationMs = Number(
          reports.reduce((acc, r) => acc + r.durationMs, 0).toFixed(2)
        );

        await createAuditLog(db, {
          actorUserId: req.authUser!.user_id,
          actorName: req.authUser!.full_name,
          actorRole: req.authUser!.role_name,
          action: 'SYSTEM_TEST_SUITE_EXECUTED',
          targetType: 'system',
          details: `Executed ${requestedSuite} verification suite(s): ${totalPassed}/${totalTests} passed in ${totalDurationMs}ms.`,
        });

        res.json({
          requested_suite: requestedSuite,
          summary: {
            total_tests: totalTests,
            passed: totalPassed,
            failed: totalFailed,
            total_duration_ms: totalDurationMs,
            executed_at: new Date().toISOString(),
          },
          reports,
        });
      } finally {
        testExecutionInProgress = false;
      }
    })
  );

  // Admin: Test SMTP Email Delivery
  router.post(
    '/admin/email/test',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      const targetEmail = String(req.body?.to_email ?? req.authUser!.email)
        .trim()
        .toLowerCase();

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(targetEmail)) {
        res.status(422).json({ message: 'Please enter a valid recipient email address.' });
        return;
      }

      if (!isSmtpConfigured()) {
        res.status(422).json({
          message:
            'SMTP email delivery is not configured yet. Add SMTP_USER and SMTP_PASS (Gmail App Password) in server secrets and restart.',
        });
        return;
      }

      const settings = await getInstitutionSettings(db);
      const result = await sendClearanceEmail({
        toEmail: targetEmail,
        toName: req.authUser!.full_name,
        subject: `[${settings.institution_short}] SMTP Email Test — Clearance Portal`,
        heading: 'SMTP Email Notification Test Successful',
        bodyText:
          'This test message confirms your UniClear SMTP mail transport (e.g., Gmail App Password) is active and delivering real clearance notifications.',
        statusLabel: 'SMTP Verified',
        statusTone: 'success',
        details: [
          { label: 'Triggered By', value: `${req.authUser!.full_name} (Administrator)` },
          { label: 'Transport', value: getMailerStatus().transport },
          { label: 'Database Engine', value: db.dialect === 'tidb' ? 'TiDB Cloud' : 'SQLite' },
        ],
        ctaLabel: 'Open UniClear Portal',
        institutionName: settings.institution_name,
      });

      if (!result.delivered) {
        res.status(502).json({
          message: result.error || 'SMTP delivery failed. Check your SMTP host, port, and App Password.',
        });
        return;
      }

      await createAuditLog(db, {
        actorUserId: req.authUser!.user_id,
        actorName: req.authUser!.full_name,
        actorRole: req.authUser!.role_name,
        action: 'EMAIL_TEST_SENT',
        targetType: 'system',
        details: `Sent SMTP test notification to ${targetEmail} (${result.messageId ?? 'ok'}).`,
      });

      res.json({
        message: `Test notification delivered to ${targetEmail}.`,
        message_id: result.messageId ?? null,
      });
    })
  );

  // Admin: Cleanse test accounts & records back to clean seeded baseline
  router.post(
    '/admin/database/cleanse',
    requireAuth,
    requireRole('admin'),
    ah(async (req: AuthedRequest, res: Response) => {
      if (req.body?.confirm !== 'CLEANSE_DATABASE') {
        res.status(422).json({
          message: "Confirmation token 'CLEANSE_DATABASE' is required.",
        });
        return;
      }

      const result = await cleanseAndReseedDatabase(db, uploadDir);

      const adminUser = await db.get<{ user_id: number }>(
        "SELECT user_id FROM users WHERE email = 'admin@miva.edu.ng'"
      );
      if (!adminUser) {
        res.status(500).json({ message: 'Failed to locate seeded administrator account.' });
        return;
      }

      const freshToken = await issueAccessToken(db, adminUser.user_id);
      const profile = await fetchFullUserPayload(db, adminUser.user_id);

      await createAuditLog(db, {
        actorUserId: adminUser.user_id,
        actorName: req.authUser!.full_name,
        actorRole: 'admin',
        action: 'DATABASE_CLEANSED_TO_BASELINE',
        targetType: 'system',
        details: `Cleansed test accounts and records; restored 10 seeded accounts (${result.deleted_uploads} uploaded test files removed).`,
      });

      res.json({
        message:
          'Database cleansed. Only the 10 seeded demonstration accounts and baseline clearance records remain.',
        deleted_uploads: result.deleted_uploads,
        token: freshToken,
        ...profile,
      });
    })
  );

  app.use('/api', router);
}

// ---------------------------------------------------------------------------
// Query Helpers
// ---------------------------------------------------------------------------
async function fetchFullUserPayload(db: AppQueryExecutor, userId: number) {
  const user = await db.get<Record<string, unknown>>(
    `SELECT
       u.user_id, u.role_id, u.department_id, u.full_name, u.email, u.account_status, u.last_login_at,
       r.role_name, r.display_name AS role_display_name,
       d.department_name, d.department_code, d.unit_type, d.location AS department_location
     FROM users u
     JOIN roles r ON r.role_id = u.role_id
     LEFT JOIN departments d ON d.department_id = u.department_id
     WHERE u.user_id = ?`,
    [userId]
  );

  const student = await db.get<Record<string, unknown>>(
    `SELECT s.*, d.department_name, d.department_code
     FROM students s
     JOIN departments d ON d.department_id = s.department_id
     WHERE s.user_id = ?`,
    [userId]
  );

  const unread = await db.get<{ count: number }>(
    'SELECT COUNT(*) AS count FROM notifications WHERE user_id = ? AND is_read = 0',
    [userId]
  );

  return {
    user: user ?? null,
    student: student ?? null,
    unread_notifications: Number(unread?.count ?? 0),
  };
}

async function fetchRequestApprovals(db: AppQueryExecutor, requestId: number) {
  return db.all<{
    approval_id: number;
    request_id: number;
    department_id: number;
    reviewed_by: number | null;
    decision: string;
    remarks: string | null;
    reviewed_at: string | null;
    department_name: string;
    department_code: string;
    unit_type: string;
    location: string;
    reviewed_by_name: string | null;
  }>(
    `SELECT
       ca.approval_id, ca.request_id, ca.department_id, ca.reviewed_by, ca.decision, ca.remarks, ca.reviewed_at, ca.created_at,
       d.department_name, d.department_code, d.unit_type, d.location,
       rev.full_name AS reviewed_by_name
     FROM clearance_approvals ca
     JOIN departments d ON d.department_id = ca.department_id
     LEFT JOIN users rev ON rev.user_id = ca.reviewed_by
     WHERE ca.request_id = ?
     ORDER BY d.unit_type ASC, d.department_id ASC`,
    [requestId]
  );
}

async function fetchRequestDocuments(db: AppQueryExecutor, requestId: number) {
  return db.all(
    `SELECT
       cd.document_id, cd.request_id, cd.department_id, cd.requirement_id,
       cd.document_label, cd.original_name, cd.mime_type, cd.file_size, cd.created_at,
       d.department_name
     FROM clearance_documents cd
     LEFT JOIN departments d ON d.department_id = cd.department_id
     WHERE cd.request_id = ?
     ORDER BY cd.created_at DESC`,
    [requestId]
  );
}

function summarizeApprovalCounts(approvals: Array<{ decision: string }>) {
  const total_units = approvals.length;
  const approved_count = approvals.filter((a) => a.decision === 'approved').length;
  const rejected_count = approvals.filter((a) => a.decision === 'rejected').length;
  const correction_count = approvals.filter((a) => a.decision === 'correction_required').length;
  const pending_count = approvals.filter((a) => a.decision === 'pending').length;
  const progress_percent = total_units > 0 ? Math.round((approved_count / total_units) * 100) : 0;

  return {
    total_units,
    approved_count,
    rejected_count,
    correction_count,
    pending_count,
    progress_percent,
  };
}

async function fetchSingleRequestDetail(db: AppQueryExecutor, requestId: number) {
  const row = await db.get<{
    request_id: number;
    student_id: number;
    overall_status: string;
    [key: string]: unknown;
  }>(
    `SELECT
       cr.*, cs.session_name,
       s.student_id, s.user_id AS student_user_id, s.matric_number, s.faculty, s.programme, s.level, s.phone,
       u.full_name AS student_name, u.email AS student_email,
       d.department_id AS student_department_id, d.department_name AS student_department_name, d.department_code AS student_department_code
     FROM clearance_requests cr
     JOIN clearance_sessions cs ON cs.session_id = cr.session_id
     JOIN students s ON s.student_id = cr.student_id
     JOIN users u ON u.user_id = s.user_id
     JOIN departments d ON d.department_id = s.department_id
     WHERE cr.request_id = ?`,
    [requestId]
  );

  if (!row) {
    return null;
  }

  const [approvals, documents] = await Promise.all([
    fetchRequestApprovals(db, requestId),
    fetchRequestDocuments(db, requestId),
  ]);
  return {
    ...row,
    approvals,
    documents,
    ...summarizeApprovalCounts(approvals),
  };
}

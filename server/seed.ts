import fs from 'node:fs';
import path from 'node:path';
import { hashPassword } from './auth.ts';
import {
  createAuditLog,
  createNotification,
  recalculateOverallStatus,
  upsertSystemSetting,
  type AppDatabase,
} from './db.ts';

export async function seedDatabase(
  db: AppDatabase,
  options: { includeDemoData?: boolean; demoPassword?: string } = {}
): Promise<void> {
  const existingRole = await db.get<{ role_id: number }>('SELECT role_id FROM roles LIMIT 1');
  if (existingRole) {
    return;
  }

  const isProd = process.env.NODE_ENV === 'production';
  const includeDemoData = options.includeDemoData ?? !isProd;
  const demoPassword =
    options.demoPassword ||
    process.env.DEMO_SEED_PASSWORD ||
    (!isProd ? 'MivaClearance@2026' : '');

  await db.transaction(async (tx) => {
    // 1. Seed Roles
    const insertRoleSql = 'INSERT INTO roles (role_name, display_name, description) VALUES (?, ?, ?)';
    const adminRoleId = (
      await tx.run(insertRoleSql, [
        'admin',
        'System Administrator',
        'Manages users, roles, departments, clearance requirements, sessions, and system audit records.',
      ])
    ).insertId;

    const deptHeadRoleId = (
      await tx.run(insertRoleSql, [
        'department_head',
        'Department Head',
        'Leads an academic department or clearance unit and reviews student clearance requests.',
      ])
    ).insertId;

    const staffRoleId = (
      await tx.run(insertRoleSql, [
        'departmental_staff',
        'Departmental Officer',
        'Authorised staff member responsible for reviewing, approving, or rejecting clearance tasks for an assigned unit.',
      ])
    ).insertId;

    const studentRoleId = (
      await tx.run(insertRoleSql, [
        'student',
        'Student',
        'Enrolled university student permitted to maintain biodata, submit clearance requests, and track progress.',
      ])
    ).insertId;

    // 2. Seed Departments & Clearance Units (MIVA Open University demonstration)
    const insertDeptSql = `INSERT INTO departments
       (department_name, department_code, unit_type, faculty, is_clearance_unit, is_active, location, description)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?)`;

    const sengDeptId = (
      await tx.run(insertDeptSql, [
        'Department of Software Engineering',
        'SENG',
        'academic',
        'School of Computing',
        0,
        'Block A, Academic Wing, Utako Campus',
        'Verifies final-year project submission, capstone repository upload, and academic standing.',
      ])
    ).insertId;

    const csDeptId = (
      await tx.run(insertDeptSql, [
        'Department of Computer Science',
        'CS',
        'academic',
        'School of Computing',
        0,
        'Block A, Academic Wing, Utako Campus',
        'Verifies academic project clearance and departmental laboratory equipment return.',
      ])
    ).insertId;

    const cybDeptId = (
      await tx.run(insertDeptSql, [
        'Department of Cyber Security',
        'CYB',
        'academic',
        'School of Computing',
        0,
        'Block B, Academic Wing, Utako Campus',
        'Verifies security lab clearance and final-year research thesis submission.',
      ])
    ).insertId;

    await tx.run(insertDeptSql, [
      'Department of Business Administration',
      'BUS',
      'academic',
      'School of Management & Social Sciences',
      0,
      'Block C, Academic Wing, Utako Campus',
      'Verifies final-year dissertation and faculty seminar attendance.',
    ]);

    // Mandatory administrative clearance units (is_clearance_unit = 1)
    const libDeptId = (
      await tx.run(insertDeptSql, [
        'University Library',
        'LIB',
        'administrative',
        'Central Administration',
        1,
        'Central e-Library Complex, Ground Floor',
        'Confirms zero overdue library books, settled fines, and digital thesis archival.',
      ])
    ).insertId;

    const burDeptId = (
      await tx.run(insertDeptSql, [
        'Bursary Unit',
        'BUR',
        'administrative',
        'Central Administration',
        1,
        'Senate Building, Finance Wing, Room 104',
        'Confirms full settlement of tuition, hostel, convocation, and administrative levies.',
      ])
    ).insertId;

    const sadDeptId = (
      await tx.run(insertDeptSql, [
        'Student Affairs Division',
        'SAD',
        'administrative',
        'Central Administration',
        1,
        'Student Centre, Ground Floor',
        'Confirms student ID card return, hostel handover, and alumni association registration.',
      ])
    ).insertId;

    const regDeptId = (
      await tx.run(insertDeptSql, [
        'Academic Registry & Exams',
        'REG',
        'administrative',
        'Central Administration',
        1,
        'Senate Building, Registry Suite 202',
        'Verifies final Senate-approved academic transcript eligibility and NYSC/certificate data.',
      ])
    ).insertId;

    // 3. Seed Clearance Sessions
    const insertSessionSql =
      'INSERT INTO clearance_sessions (session_name, is_active, starts_at, ends_at) VALUES (?, ?, ?, ?)';
    const session2024Id = (
      await tx.run(insertSessionSql, ['2024/2025 Academic Session', 0, '2025-07-01', '2025-11-30'])
    ).insertId;
    const session2025Id = (
      await tx.run(insertSessionSql, ['2025/2026 Academic Session', 1, '2026-07-01', '2026-12-31'])
    ).insertId;
    await tx.run(insertSessionSql, ['2026/2027 Academic Session', 1, '2027-01-01', '2027-12-31']);

    // 4. Seed Clearance Requirements
    const insertReqSql = `INSERT INTO clearance_requirements
       (department_id, title, description, clearance_type, requires_document, is_mandatory, is_active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`;

    await tx.run(insertReqSql, [
      sengDeptId,
      'Approved Final-Year Project Bound / PDF Copy',
      'Upload signed project approval page or repository confirmation receipt from your supervisor.',
      'Graduation Clearance',
      1,
      1,
    ]);
    await tx.run(insertReqSql, [
      csDeptId,
      'Departmental Lab & Project Clearance',
      'Submit final-year project approval confirmation from the Computer Science project coordinator.',
      'Graduation Clearance',
      1,
      1,
    ]);
    await tx.run(insertReqSql, [
      cybDeptId,
      'Security Lab & Thesis Sign-Off',
      'Confirm return of any hardware security tokens and upload signed thesis acceptance.',
      'Graduation Clearance',
      1,
      1,
    ]);
    await tx.run(insertReqSql, [
      libDeptId,
      'Library Book Return & E-Thesis Deposit',
      'Ensure all borrowed physical textbooks are returned and digital thesis PDF is archived.',
      'All',
      0,
      1,
    ]);
    await tx.run(insertReqSql, [
      burDeptId,
      'Tuition & Convocation Fee Payment Receipt',
      'Upload official university Bursary payment receipt confirming zero outstanding balance.',
      'All',
      1,
      1,
    ]);
    await tx.run(insertReqSql, [
      sadDeptId,
      'Student ID Card & Alumni Registration',
      'Confirm surrender/deactivation of physical student ID card and completion of alumni exit survey.',
      'All',
      0,
      1,
    ]);
    await tx.run(insertReqSql, [
      regDeptId,
      'Senate Result & Biodata Verification',
      'Confirm full name, matriculation number, and JAMB registration details match Senate records.',
      'All',
      0,
      1,
    ]);

    // 5. Default Institution Settings
    await upsertSystemSetting(tx, 'institution_name', 'MIVA Open University, Abuja');
    await upsertSystemSetting(tx, 'institution_short', 'MIVA');
    await upsertSystemSetting(
      tx,
      'institution_address',
      'Plot 1059, O.P. Fingesi Street, Utako District, Abuja, Nigeria'
    );
    await upsertSystemSetting(tx, 'registrar_name', 'Office of the Registrar');
    await upsertSystemSetting(
      tx,
      'clearance_portal_title',
      'University Student Clearance Management System'
    );

    // 6. Demo Accounts & Sample Applications (only in non-production / explicit demo mode)
    if (includeDemoData && demoPassword) {
      const pwHash = hashPassword(demoPassword);

      const insertUserSql = `INSERT INTO users (role_id, department_id, full_name, email, password_hash, account_status)
         VALUES (?, ?, ?, ?, ?, 'active')`;

      const adminUserId = (
        await tx.run(insertUserSql, [
          adminRoleId,
          null,
          'Dr. Ibrahim Musa (Admin)',
          'admin@miva.edu.ng',
          pwHash,
        ])
      ).insertId;

      const sengStaffId = (
        await tx.run(insertUserSql, [
          deptHeadRoleId,
          sengDeptId,
          'Dr. Sadiq Abdullahi',
          'seng.officer@miva.edu.ng',
          pwHash,
        ])
      ).insertId;

      const libStaffId = (
        await tx.run(insertUserSql, [
          staffRoleId,
          libDeptId,
          'Hajia Zainab Lawal',
          'library.officer@miva.edu.ng',
          pwHash,
        ])
      ).insertId;

      const burStaffId = (
        await tx.run(insertUserSql, [
          staffRoleId,
          burDeptId,
          'Mr. Tunde Adeyemi',
          'bursary.officer@miva.edu.ng',
          pwHash,
        ])
      ).insertId;

      const sadStaffId = (
        await tx.run(insertUserSql, [
          staffRoleId,
          sadDeptId,
          'Mrs. Ngozi Eze',
          'studentaffairs.officer@miva.edu.ng',
          pwHash,
        ])
      ).insertId;

      const regStaffId = (
        await tx.run(insertUserSql, [
          staffRoleId,
          regDeptId,
          'Mallam Umar Farouk',
          'registry.officer@miva.edu.ng',
          pwHash,
        ])
      ).insertId;

      const insertStudentSql = `INSERT INTO students (user_id, department_id, matric_number, faculty, programme, level, phone, entry_year)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;

      // Student 1: Abubakar Yusuf
      const stu1UserId = (
        await tx.run(insertUserSql, [
          studentRoleId,
          sengDeptId,
          'Abubakar Abubakar Yusuf',
          'abubakar.yusuf@miva.edu.ng',
          pwHash,
        ])
      ).insertId;
      const stu1Id = (
        await tx.run(insertStudentSql, [
          stu1UserId,
          sengDeptId,
          '2023/A/SENG/0125',
          'School of Computing',
          'B.Sc. Software Engineering',
          '400 Level',
          '+234 803 000 0125',
          '2023',
        ])
      ).insertId;

      // Student 2: Amina Bello
      const stu2UserId = (
        await tx.run(insertUserSql, [
          studentRoleId,
          sengDeptId,
          'Amina Bello',
          'amina.bello@miva.edu.ng',
          pwHash,
        ])
      ).insertId;
      const stu2Id = (
        await tx.run(insertStudentSql, [
          stu2UserId,
          sengDeptId,
          '2023/A/SENG/0142',
          'School of Computing',
          'B.Sc. Software Engineering',
          '400 Level',
          '+234 803 000 0142',
          '2023',
        ])
      ).insertId;

      // Student 3: Chinedu Okafor
      const stu3UserId = (
        await tx.run(insertUserSql, [
          studentRoleId,
          csDeptId,
          'Chinedu Okafor',
          'chinedu.okafor@miva.edu.ng',
          pwHash,
        ])
      ).insertId;
      const stu3Id = (
        await tx.run(insertStudentSql, [
          stu3UserId,
          csDeptId,
          '2023/A/CS/0088',
          'School of Computing',
          'B.Sc. Computer Science',
          '400 Level',
          '+234 803 000 0088',
          '2023',
        ])
      ).insertId;

      // Student 4: Fatima Danladi
      const stu4UserId = (
        await tx.run(insertUserSql, [
          studentRoleId,
          cybDeptId,
          'Fatima Danladi',
          'fatima.danladi@miva.edu.ng',
          pwHash,
        ])
      ).insertId;
      const stu4Id = (
        await tx.run(insertStudentSql, [
          stu4UserId,
          cybDeptId,
          '2023/A/CYB/0051',
          'School of Computing',
          'B.Sc. Cyber Security',
          '400 Level',
          '+234 803 000 0051',
          '2023',
        ])
      ).insertId;

      const insertReqSql = `INSERT INTO clearance_requests
         (reference_code, student_id, session_id, clearance_type, justification, overall_status, submitted_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`;
      const insertApprovalSql = `INSERT INTO clearance_approvals
         (request_id, department_id, reviewed_by, decision, remarks, reviewed_at)
         VALUES (?, ?, ?, ?, ?, ?)`;

      // Request A: Abubakar - In Progress
      const reqAId = (
        await tx.run(insertReqSql, [
          'MIVA-CLR-2026-0001',
          stu1Id,
          session2025Id,
          'Graduation Clearance',
          'Final-year graduating student clearance for B.Sc. Software Engineering.',
          '2026-11-18 09:30:00',
        ])
      ).insertId;
      await tx.run(insertApprovalSql, [
        reqAId,
        sengDeptId,
        sengStaffId,
        'approved',
        'Final-year project report and source repository verified.',
        '2026-11-19 11:15:00',
      ]);
      await tx.run(insertApprovalSql, [
        reqAId,
        libDeptId,
        libStaffId,
        'approved',
        'No overdue items; digital project copy archived.',
        '2026-11-20 14:20:00',
      ]);
      await tx.run(insertApprovalSql, [reqAId, burDeptId, null, 'pending', null, null]);
      await tx.run(insertApprovalSql, [reqAId, sadDeptId, null, 'pending', null, null]);
      await tx.run(insertApprovalSql, [reqAId, regDeptId, null, 'pending', null, null]);
      await recalculateOverallStatus(tx, reqAId);

      // Request B: Abubakar - Historical Approved
      const reqBId = (
        await tx.run(insertReqSql, [
          'MIVA-CLR-2025-0094',
          stu1Id,
          session2024Id,
          'SIWES / Academic Standing Clearance',
          'Completion of 300-level industrial training clearance obligations.',
          '2025-10-10 10:00:00',
        ])
      ).insertId;
      await tx.run(insertApprovalSql, [reqBId, sengDeptId, sengStaffId, 'approved', 'SIWES logbook approved.', '2025-10-12 09:00:00']);
      await tx.run(insertApprovalSql, [reqBId, libDeptId, libStaffId, 'approved', 'Cleared.', '2025-10-12 13:30:00']);
      await tx.run(insertApprovalSql, [reqBId, burDeptId, burStaffId, 'approved', 'All 300L fees settled.', '2025-10-13 10:45:00']);
      await tx.run(insertApprovalSql, [reqBId, sadDeptId, sadStaffId, 'approved', 'Good conduct verified.', '2025-10-14 15:10:00']);
      await tx.run(insertApprovalSql, [reqBId, regDeptId, regStaffId, 'approved', 'Records up to date.', '2025-10-15 11:00:00']);
      await recalculateOverallStatus(tx, reqBId);

      // Request C: Amina Bello - Approved
      const reqCId = (
        await tx.run(insertReqSql, [
          'MIVA-CLR-2026-0002',
          stu2Id,
          session2025Id,
          'Graduation Clearance',
          'Graduation and NYSC mobilisation clearance request.',
          '2026-11-10 08:15:00',
        ])
      ).insertId;
      await tx.run(insertApprovalSql, [reqCId, sengDeptId, sengStaffId, 'approved', 'Cleared by Department.', '2026-11-11 10:00:00']);
      await tx.run(insertApprovalSql, [reqCId, libDeptId, libStaffId, 'approved', 'Cleared by Library.', '2026-11-11 16:00:00']);
      await tx.run(insertApprovalSql, [reqCId, burDeptId, burStaffId, 'approved', 'Zero balance verified.', '2026-11-12 09:30:00']);
      await tx.run(insertApprovalSql, [reqCId, sadDeptId, sadStaffId, 'approved', 'ID surrendered & alumni form filled.', '2026-11-12 14:00:00']);
      await tx.run(insertApprovalSql, [reqCId, regDeptId, regStaffId, 'approved', 'Approved for Senate graduation list.', '2026-11-13 11:20:00']);
      await recalculateOverallStatus(tx, reqCId);

      // Request D: Chinedu Okafor - Correction Required
      const reqDId = (
        await tx.run(insertReqSql, [
          'MIVA-CLR-2026-0003',
          stu3Id,
          session2025Id,
          'Graduation Clearance',
          'Final-year clearance for convocation and certificate issuance.',
          '2026-11-15 12:00:00',
        ])
      ).insertId;
      await tx.run(insertApprovalSql, [reqDId, csDeptId, null, 'pending', null, null]);
      await tx.run(insertApprovalSql, [reqDId, libDeptId, libStaffId, 'approved', 'Library account cleared.', '2026-11-16 10:15:00']);
      await tx.run(insertApprovalSql, [
        reqDId,
        burDeptId,
        burStaffId,
        'correction_required',
        'Convocation levy receipt attached is blurry and missing RRR reference. Please re-upload a legible PDF receipt.',
        '2026-11-17 09:45:00',
      ]);
      await tx.run(insertApprovalSql, [reqDId, sadDeptId, null, 'pending', null, null]);
      await tx.run(insertApprovalSql, [reqDId, regDeptId, null, 'pending', null, null]);
      await recalculateOverallStatus(tx, reqDId);

      // Request E: Fatima Danladi - Rejected
      const reqEId = (
        await tx.run(insertReqSql, [
          'MIVA-CLR-2026-0004',
          stu4Id,
          session2025Id,
          'Graduation Clearance',
          'Requesting final-year clearance before convocation.',
          '2026-11-14 15:30:00',
        ])
      ).insertId;
      await tx.run(insertApprovalSql, [reqEId, cybDeptId, null, 'pending', null, null]);
      await tx.run(insertApprovalSql, [
        reqEId,
        libDeptId,
        libStaffId,
        'rejected',
        'Outstanding unreturned textbook: "Network Security Essentials" (Call No. QA76.9) borrowed on 2026-08-12.',
        '2026-11-16 11:40:00',
      ]);
      await tx.run(insertApprovalSql, [reqEId, burDeptId, burStaffId, 'approved', 'Tuition cleared.', '2026-11-16 13:00:00']);
      await tx.run(insertApprovalSql, [reqEId, sadDeptId, null, 'pending', null, null]);
      await tx.run(insertApprovalSql, [reqEId, regDeptId, null, 'pending', null, null]);
      await recalculateOverallStatus(tx, reqEId);

      // Notifications
      await createNotification(tx, {
        userId: stu1UserId,
        requestId: reqAId,
        title: 'University Library Approved Your Request',
        message: 'MIVA-CLR-2026-0001 was approved by University Library: No overdue items; digital project copy archived.',
        type: 'success',
      });
      await createNotification(tx, {
        userId: stu1UserId,
        requestId: reqAId,
        title: 'Department of Software Engineering Approved Your Request',
        message: 'MIVA-CLR-2026-0001 was approved by Department of Software Engineering.',
        type: 'success',
      });
      await createNotification(tx, {
        userId: stu2UserId,
        requestId: reqCId,
        title: 'Final Clearance Approved',
        message: 'All required university units have approved MIVA-CLR-2026-0002. Your printable clearance summary is ready.',
        type: 'success',
      });
      await createNotification(tx, {
        userId: stu3UserId,
        requestId: reqDId,
        title: 'Correction Required by Bursary Unit',
        message: 'Bursary Unit requested corrections for MIVA-CLR-2026-0003: Convocation levy receipt is blurry and missing RRR reference.',
        type: 'warning',
      });
      await createNotification(tx, {
        userId: stu4UserId,
        requestId: reqEId,
        title: 'Clearance Rejected by University Library',
        message: 'University Library rejected MIVA-CLR-2026-0004 due to an unreturned textbook.',
        type: 'error',
      });

      // Audit logs
      await createAuditLog(tx, {
        actorUserId: adminUserId,
        actorName: 'Dr. Ibrahim Musa (Admin)',
        actorRole: 'admin',
        action: 'SYSTEM_INITIALIZED',
        targetType: 'system',
        details: 'Initialised MIVA Open University clearance units, requirements, and demonstration records.',
      });
      await createAuditLog(tx, {
        actorUserId: libStaffId,
        actorName: 'Hajia Zainab Lawal',
        actorRole: 'departmental_staff',
        action: 'APPROVAL_DECISION',
        targetType: 'clearance_approval',
        targetId: reqAId,
        details: 'Approved MIVA-CLR-2026-0001 for University Library.',
      });
      await createAuditLog(tx, {
        actorUserId: burStaffId,
        actorName: 'Mr. Tunde Adeyemi',
        actorRole: 'departmental_staff',
        action: 'CORRECTION_REQUESTED',
        targetType: 'clearance_approval',
        targetId: reqDId,
        details: 'Requested correction on MIVA-CLR-2026-0003 for Bursary Unit.',
      });
      await createAuditLog(tx, {
        actorUserId: libStaffId,
        actorName: 'Hajia Zainab Lawal',
        actorRole: 'departmental_staff',
        action: 'APPROVAL_REJECTED',
        targetType: 'clearance_approval',
        targetId: reqEId,
        details: 'Rejected MIVA-CLR-2026-0004 for University Library due to unreturned textbook.',
      });
    }
  });
}

export async function cleanseAndReseedDatabase(
  db: AppDatabase,
  uploadDir?: string,
  demoPassword?: string
): Promise<{ deleted_uploads: number }> {
  const docRows = await db.all<{ stored_name: string }>(
    'SELECT stored_name FROM clearance_documents'
  );

  await db.transaction(async (tx) => {
    const tablesInDeleteOrder = [
      'email_dispatches',
      'personal_access_tokens',
      'notifications',
      'audit_logs',
      'clearance_documents',
      'clearance_approvals',
      'clearance_requests',
      'students',
      'users',
      'clearance_requirements',
      'clearance_sessions',
      'departments',
      'roles',
      'system_settings',
    ];

    for (const table of tablesInDeleteOrder) {
      await tx.run(`DELETE FROM ${table}`);
    }

    if (tx.dialect === 'sqlite') {
      try {
        await tx.run('DELETE FROM sqlite_sequence');
      } catch {
        // sqlite_sequence may not exist if no autoincrement inserts occurred yet
      }
    }
  });

  await seedDatabase(db, {
    includeDemoData: true,
    demoPassword: demoPassword || process.env.DEMO_SEED_PASSWORD || 'MivaClearance@2026',
  });

  let deletedUploads = 0;
  if (uploadDir && fs.existsSync(uploadDir)) {
    for (const doc of docRows) {
      const target = path.join(uploadDir, path.basename(doc.stored_name));
      if (fs.existsSync(target)) {
        try {
          fs.unlinkSync(target);
          deletedUploads += 1;
        } catch {
          // ignore cleanup failure on individual file
        }
      }
    }
  }

  return { deleted_uploads: deletedUploads };
}

# UniClear — University Student Clearance Management System

**Project Title:** Development of Clearance Management System for University Students in Nigeria  
**Demonstration Institution:** MIVA Open University, Abuja (designed to be adaptable for Nigerian universities such as Bayero University Kano, Federal University Dutse, and Al-Qalam University)

---

## 1. Architecture & Runtime Transparency

This repository contains **both**:
1. **Production Target Backend (`/laravel-backend`)**: Complete PHP 8.2 / Laravel 11 + MySQL 8 backend source code (migrations, Eloquent models, Sanctum authentication, RBAC middleware & policies, `ClearanceWorkflowService`, REST controllers, seeders, and PHPUnit feature tests).
2. **Live Browser Preview Runtime (`/server.ts` + `/server/*` + `/src/*`)**: Because the Google AI Studio execution sandbox provides Node.js v22 without PHP, Composer, or a MySQL server daemon, the live preview serves the React frontend through Express and persists all records in a real relational SQLite database (`data/clearance.db` via `node:sqlite`) implementing the **exact same REST API contract, RBAC checks, scrypt password hashing, multipart document uploads, audit logs, and status calculation rules**.

> **Important Note:** Nothing in the browser preview uses `localStorage` or simulated frontend-only state—every login, clearance submission, departmental approval/rejection, correction resubmission, document upload, notification, and admin action persists to the server database.

---

## 2. Chapter 3 Specification Alignment & Diagram Corrections

During implementation against the Chapters 1–3 specification, the following inconsistencies in Chapter 3 diagrams/tables were identified and resolved without altering the project's purpose:

1. **Table 3.2 Duplicate Table Numbering (Page 37):** The schema diagram labeled `DEPARTMENTS` as both `Table 3.2` and `Table 3.3`, and `CLEARANCE_REQUESTS` as both `Table 3.5` and `Table 3.6`. The implementation normalizes the six core entities cleanly as `roles`, `departments`, `users`, `students`, `clearance_requests`, and `clearance_approvals`.
2. **Nullable Reviewer Fields on Pending Approvals (`Table 3.6`):** `Table 3.6` marked `reviewed_by` and `reviewed_at` as `NOT NULL`. Newly routed tasks begin in `pending` state before any officer acts; therefore `reviewed_by` and `reviewed_at` are `NULL` until a decision is recorded, and `UNIQUE (request_id, department_id)` prevents duplicate approval records per unit.
3. **Redundant `ClearanceStatuses` Entity (`Figure 3.1`, Page 32):** `Figure 3.1` depicted a separate `ClearanceStatuses` table absent from the ERD (`Figure 3.4`). Overall clearance status is instead computed deterministically from all stored `clearance_approvals` records and indexed on `clearance_requests.overall_status`.
4. **Incomplete Flowchart (`Figure 3.3`, Page 33):** `Figure 3.3` omitted multi-unit parallel approvals and the correction-request loop described in Sections 3.1 and 3.2.1. The implemented workflow supports `pending`, `in_progress`, `correction_required` (with student resubmission), `approved` (only when **all** required units approve), and `rejected`.
5. **Registration & RBAC Enforcement (`Figure 3.2` & Section 3.8.2):** Public registration creates `student` accounts exclusively; only System Administrators can create or assign `departmental_staff`, `department_head`, or `admin` roles.

---

## 3. Implemented Features

### Priority 1 (Core Workflow — Live & Tested)
- **Authentication & RBAC:** Student registration, secure login/logout, password hashing (`scrypt` in Node preview / `bcrypt` via `Hash::make` in Laravel), Bearer token authentication held in memory, active-account enforcement, and strict role & department-unit authorization.
- **Student Dashboard & Profile:** Complete student academic profile (`full_name`, `matric_number`, `email`, `faculty`, `department`, `programme`, `level`), real-time clearance stats, and active request progress tracking.
- **Clearance Request Submission & Routing:** Profile completeness verification, active session & clearance type selection, automatic routing to the student's academic department + all mandatory clearance units, and duplicate active submission prevention (`409 Conflict`).
- **Departmental Personnel Review:** Unit-scoped dashboard counts (`pending`, `approved`, `rejected`, `correction_required`), searchable/filterable assigned queue, request detail view, approve/reject/request-corrections actions with mandatory rejection/correction reasons, and cross-department protection (`403 Forbidden`).
- **Administrator Management:** Institution-wide request monitor, user account creation/editing/role assignment, account activation/deactivation (with immediate token revocation), academic department & administrative unit CRUD, academic session management, and clearance requirement rules.

### Priority 2 (Operational Completeness — Live & Tested)
- **Supporting Document Uploads:** Authenticated multipart file uploads (`PDF`, `JPG`, `PNG` up to 5MB), path-confined storage, authorized downloads (owner, assigned unit staff, or admin only), and removal before final approval.
- **Notifications Center:** In-app notifications generated on submission, unit approval, correction request, rejection, and final clearance completion, with unread filter and mark-read controls.
- **Printable Clearance Summary Certificate:** Unlocked strictly when every required unit has approved; renders an official print/PDF-ready clearance certificate.
- **Reports & Audit Logs:** Session, faculty, and unit-level summary tables, searchable `audit_logs` trail, downloadable CSV export (`clearance_report.csv`), and university profile configuration for multi-institution adaptability.

---

## 4. Local Development Demo Credentials

> **Security Warning:** Demo accounts are seeded **only** in local/development environments (`NODE_ENV !== 'production'` or Laravel `local`/`testing` environments). Do not deploy default demo credentials to production.

Default local development password for all seeded demo accounts: **`MivaClearance@2026`** (override via `DEMO_SEED_PASSWORD` in `.env`).

| Role | Department / Unit | Email |
| :--- | :--- | :--- |
| System Administrator | System-Wide | `admin@miva.edu.ng` |
| Department Head | Dept. of Software Engineering | `seng.officer@miva.edu.ng` |
| Departmental Officer | University Library | `library.officer@miva.edu.ng` |
| Departmental Officer | Bursary Unit | `bursary.officer@miva.edu.ng` |
| Departmental Officer | Student Affairs Division | `studentaffairs.officer@miva.edu.ng` |
| Departmental Officer | Academic Registry & Exams | `registry.officer@miva.edu.ng` |
| Student (In-Progress + Approved History) | Software Engineering | `abubakar.yusuf@miva.edu.ng` |
| Student (Fully Approved) | Software Engineering | `amina.bello@miva.edu.ng` |
| Student (Correction Required) | Computer Science | `chinedu.okafor@miva.edu.ng` |
| Student (Rejected) | Cyber Security | `fatima.danladi@miva.edu.ng` |

---

## 5. Running the Application Locally

### Option A: Live Preview Stack (React + Express + SQLite)
```bash
# 1. Install Node dependencies
npm install

# 2. Copy environment configuration and fill in your secrets
# Note: Google AI Studio Secrets are NEVER exported in ZIP/GitHub downloads.
# Add your TiDB Cloud (TIDB_*) and Gmail App Password (SMTP_USER / SMTP_PASS) values in .env.
cp .env.example .env

# 3. Start full-stack server (API + React Vite frontend on http://localhost:3000)
npm run dev

# 4. Run automated unit, integration, and performance tests
npm test
```

### Option B: Production Stack (React + Laravel 11 + MySQL)
Requires **PHP >= 8.2**, **Composer**, and **MySQL 8.0+**.

```bash
# 1. Create MySQL database
mysql -u root -p -e "CREATE DATABASE university_clearance CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"

# 2. Configure Laravel backend
cd laravel-backend
composer install
cp .env.example .env
php artisan key:generate
# Edit .env with your MySQL and MAIL_* SMTP credentials

# 3. Run MySQL migrations and seeders
php artisan migrate --seed

# 4. Run Laravel PHPUnit feature tests
php artisan test

# 5. Start Laravel API server (http://localhost:8000)
php artisan serve --port=8000
```

Then configure Vite (`vite.config.ts`) or your reverse proxy to forward `/api/*` to `http://127.0.0.1:8000` and run `npm run build` for the React frontend.

---

## 6. Deployment & Email Checklist (After Exporting)
- **Environment Secrets:** AI Studio Secrets are not included in exported archives or GitHub pushes. Set `SMTP_USER`, `SMTP_PASS` (16-character Gmail App Password), `SMTP_HOST="smtp.gmail.com"`, `SMTP_PORT="587"`, `SMTP_SECURE="false"`, `SMTP_FROM_EMAIL`, and `TIDB_*` in your `.env` or hosting provider's Environment Variables panel.
- **Verify in Admin Dashboard:** Sign in as Admin, open **Reports & Settings**, check the **Email Notification Delivery** status badge, and click **Send Test Email** to confirm live delivery or view any SMTP error message.
- **Outbound SMTP Ports on Cloud Hosts:** If your hosting provider blocks outbound port `587`, switch `SMTP_PORT="465"` and `SMTP_SECURE="true"` (or use an HTTPS transactional mail provider).
- **Local Laptop `self-signed certificate in certificate chain (ESOCKET)`:** Windows antivirus mail shields (Avast, Kaspersky, Bitdefender, ESET) or campus/corporate proxies often re-sign outbound SMTP TLS traffic with a local root CA not trusted by Node's built-in store. Either supply the root CA via `SMTP_CA_CERT_PATH`, disable Mail SSL scanning for `smtp.gmail.com`, or set `SMTP_TLS_REJECT_UNAUTHORIZED="false"` in your local `.env` (keep `"true"` in production).
- **Laravel PHPUnit Runtime:** PHP, Composer, and MySQL are not installed in the Google AI Studio sandbox, so the `/laravel-backend` PHPUnit suite should be run in a local/CI PHP 8.2+ environment.

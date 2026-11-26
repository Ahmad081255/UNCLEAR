import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import mysql, { type Pool, type PoolConnection, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';

export type DbDialect = 'sqlite' | 'tidb';

export interface RunResult {
  insertId: number;
  changes: number;
}

export interface AppQueryExecutor {
  readonly dialect: DbDialect;
  get<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  run(sql: string, params?: unknown[]): Promise<RunResult>;
  exec(sql: string): Promise<void>;
}

export interface AppDatabase extends AppQueryExecutor {
  transaction<T>(fn: (tx: AppQueryExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

let sharedDbInstance: AppDatabase | null = null;

export function nowUtc(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

export function getDbPath(): string {
  const configured = process.env.SQLITE_DB_PATH?.trim();
  if (configured) {
    return path.resolve(process.cwd(), configured);
  }
  return path.resolve(process.cwd(), 'data', 'clearance.db');
}

export function getUploadDir(): string {
  return path.resolve(process.cwd(), 'storage', 'uploads');
}

export function isTidbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim() || process.env.TIDB_HOST?.trim());
}

function normalizeSqlParams(params: unknown[] = []): SQLInputValue[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p as SQLInputValue;
  });
}

// -----------------------------------------------------------------------------
// SQLite Adapter (Local fallback + Isolated Test Runner)
// -----------------------------------------------------------------------------
class SqliteAdapter implements AppDatabase {
  readonly dialect: DbDialect = 'sqlite';
  private db: DatabaseSync;
  private inTx = false;

  constructor(targetPath: string) {
    if (targetPath !== ':memory:') {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    }
    this.db = new DatabaseSync(targetPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (targetPath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const clean = normalizeSqlParams(params);
    return this.db.prepare(sql).get(...clean) as T | undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const clean = normalizeSqlParams(params);
    return this.db.prepare(sql).all(...clean) as T[];
  }

  async run(sql: string, params: unknown[] = []): Promise<RunResult> {
    const clean = normalizeSqlParams(params);
    const res = this.db.prepare(sql).run(...clean);
    return {
      insertId: Number(res.lastInsertRowid ?? 0),
      changes: Number(res.changes ?? 0),
    };
  }

  async exec(sql: string): Promise<void> {
    this.db.exec(sql);
  }

  async transaction<T>(fn: (tx: AppQueryExecutor) => Promise<T>): Promise<T> {
    if (this.inTx) {
      return fn(this);
    }
    this.inTx = true;
    this.db.exec('BEGIN');
    try {
      const result = await fn(this);
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error after closed/failed tx
      }
      throw err;
    } finally {
      this.inTx = false;
    }
  }

  async close(): Promise<void> {
    this.db.close();
  }
}

// -----------------------------------------------------------------------------
// TiDB Cloud Serverless Adapter (MySQL Wire Protocol over TLS)
// -----------------------------------------------------------------------------
interface MysqlQueryable {
  execute<T extends RowDataPacket[] | ResultSetHeader>(
    sql: string,
    values?: unknown[]
  ): Promise<[T, unknown]>;
  query(sql: string): Promise<unknown>;
}

class TidbQueryExecutor implements AppQueryExecutor {
  readonly dialect: DbDialect = 'tidb';
  protected executor: MysqlQueryable;

  constructor(executor: Pool | PoolConnection) {
    this.executor = executor as unknown as MysqlQueryable;
  }

  async get<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    const clean = normalizeSqlParams(params) as unknown[];
    const [rows] = await this.executor.execute<RowDataPacket[]>(sql, clean);
    return rows[0] as T | undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const clean = normalizeSqlParams(params) as unknown[];
    const [rows] = await this.executor.execute<RowDataPacket[]>(sql, clean);
    return rows as T[];
  }

  async run(sql: string, params: unknown[] = []): Promise<RunResult> {
    const clean = normalizeSqlParams(params) as unknown[];
    const [result] = await this.executor.execute<ResultSetHeader>(sql, clean);
    return {
      insertId: Number(result.insertId ?? 0),
      changes: Number(result.affectedRows ?? 0),
    };
  }

  async exec(sql: string): Promise<void> {
    await this.executor.query(sql);
  }
}

class TidbAdapter extends TidbQueryExecutor implements AppDatabase {
  private pool: Pool;

  constructor(pool: Pool) {
    super(pool);
    this.pool = pool;
  }

  async transaction<T>(fn: (tx: AppQueryExecutor) => Promise<T>): Promise<T> {
    const conn = await this.pool.getConnection();
    await conn.beginTransaction();
    const txExec = new TidbQueryExecutor(conn);
    try {
      const result = await fn(txExec);
      await conn.commit();
      return result;
    } catch (err) {
      try {
        await conn.rollback();
      } catch {
        // ignore rollback failure
      }
      throw err;
    } finally {
      conn.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

function buildTidbConfig(): { poolOptions: mysql.PoolOptions; databaseName: string } {
  const sslConfig: mysql.PoolOptions['ssl'] = {
    minVersion: 'TLSv1.2',
    rejectUnauthorized: process.env.TIDB_SSL_REJECT_UNAUTHORIZED !== 'false',
  };

  const caPath = process.env.TIDB_CA_PATH?.trim();
  if (caPath && fs.existsSync(path.resolve(process.cwd(), caPath))) {
    sslConfig.ca = fs.readFileSync(path.resolve(process.cwd(), caPath), 'utf8');
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (databaseUrl) {
    const parsed = new URL(databaseUrl);
    const dbName = parsed.pathname.replace(/^\//, '').trim() || process.env.TIDB_DATABASE?.trim() || 'uniclear';
    return {
      databaseName: dbName,
      poolOptions: {
        host: parsed.hostname,
        port: Number(parsed.port || 4000),
        user: decodeURIComponent(parsed.username),
        password: decodeURIComponent(parsed.password),
        database: dbName,
        ssl: sslConfig,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        dateStrings: true,
        decimalNumbers: true,
        charset: 'utf8mb4',
      },
    };
  }

  const host = process.env.TIDB_HOST?.trim() || '';
  const port = Number(process.env.TIDB_PORT || 4000);
  const user = process.env.TIDB_USER?.trim() || '';
  const password = process.env.TIDB_PASSWORD ?? '';
  const dbName = process.env.TIDB_DATABASE?.trim() || 'uniclear';

  return {
    databaseName: dbName,
    poolOptions: {
      host,
      port,
      user,
      password,
      database: dbName,
      ssl: process.env.TIDB_SSL === 'false' ? undefined : sslConfig,
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      dateStrings: true,
      decimalNumbers: true,
      charset: 'utf8mb4',
    },
  };
}

async function createTidbDatabase(): Promise<AppDatabase> {
  const { poolOptions, databaseName } = buildTidbConfig();
  if (!/^[a-zA-Z0-9_]+$/.test(databaseName)) {
    throw new Error('Invalid TiDB database name. Use alphanumeric characters and underscores only.');
  }

  // Ensure target database exists before opening the main pool
  const { database: _omit, ...bootstrapOptions } = poolOptions;
  let bootstrapConn: mysql.Connection | null = null;
  try {
    bootstrapConn = await mysql.createConnection(bootstrapOptions);
    await bootstrapConn.query(
      `CREATE DATABASE IF NOT EXISTS \`${databaseName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[TiDB] Bootstrap CREATE DATABASE skipped (${message}); connecting directly to "${databaseName}".`);
  } finally {
    if (bootstrapConn) {
      await bootstrapConn.end().catch(() => {});
    }
  }

  const pool = mysql.createPool(poolOptions);
  const adapter = new TidbAdapter(pool);
  await adapter.get('SELECT 1 AS ok');
  await initializeTidbSchema(adapter);
  return adapter;
}

export async function getDb(customPath?: string): Promise<AppDatabase> {
  // Custom paths (':memory:' or temp paths in tests) always use isolated SQLite
  if (customPath) {
    const targetPath = customPath === ':memory:' ? ':memory:' : path.resolve(customPath);
    fs.mkdirSync(getUploadDir(), { recursive: true });
    const sqlite = new SqliteAdapter(targetPath);
    await initializeSqliteSchema(sqlite);
    return sqlite;
  }

  if (sharedDbInstance) {
    return sharedDbInstance;
  }

  fs.mkdirSync(getUploadDir(), { recursive: true });

  if (isTidbConfigured()) {
    const tidb = await createTidbDatabase();
    sharedDbInstance = tidb;
    console.log('[DB] Connected to live TiDB Cloud database (MySQL TLS).');
    return sharedDbInstance;
  }

  const sqlite = new SqliteAdapter(getDbPath());
  await initializeSqliteSchema(sqlite);
  sharedDbInstance = sqlite;
  console.log(`[DB] Connected to local SQLite database at ${getDbPath()}.`);
  return sharedDbInstance;
}

export async function closeDb(): Promise<void> {
  if (sharedDbInstance) {
    await sharedDbInstance.close();
    sharedDbInstance = null;
  }
}

// -----------------------------------------------------------------------------
// Schema Definitions (SQLite & TiDB Cloud MySQL-Compatible DDL)
// -----------------------------------------------------------------------------
export async function initializeSqliteSchema(db: AppQueryExecutor): Promise<void> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      role_id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_name TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS departments (
      department_id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_name TEXT NOT NULL UNIQUE,
      department_code TEXT NOT NULL UNIQUE,
      unit_type TEXT NOT NULL CHECK (unit_type IN ('academic', 'administrative')),
      faculty TEXT,
      is_clearance_unit INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      location TEXT NOT NULL,
      description TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      user_id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_id INTEGER NOT NULL,
      department_id INTEGER NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      account_status TEXT NOT NULL DEFAULT 'active' CHECK (account_status IN ('active', 'inactive')),
      last_login_at TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (role_id) REFERENCES roles(role_id) ON DELETE RESTRICT,
      FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS students (
      student_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE,
      department_id INTEGER NOT NULL,
      matric_number TEXT NOT NULL UNIQUE,
      faculty TEXT NOT NULL,
      programme TEXT NOT NULL,
      level TEXT NOT NULL,
      phone TEXT,
      entry_year TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
      FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS clearance_sessions (
      session_id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_name TEXT NOT NULL UNIQUE,
      is_active INTEGER NOT NULL DEFAULT 1,
      starts_at TEXT,
      ends_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS clearance_requirements (
      requirement_id INTEGER PRIMARY KEY AUTOINCREMENT,
      department_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      clearance_type TEXT NOT NULL DEFAULT 'All',
      requires_document INTEGER NOT NULL DEFAULT 0,
      is_mandatory INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS clearance_requests (
      request_id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference_code TEXT NOT NULL UNIQUE,
      student_id INTEGER NOT NULL,
      session_id INTEGER NOT NULL,
      clearance_type TEXT NOT NULL,
      justification TEXT NOT NULL,
      student_notes TEXT,
      overall_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (overall_status IN ('pending', 'in_progress', 'correction_required', 'approved', 'rejected')),
      submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (student_id) REFERENCES students(student_id) ON DELETE CASCADE,
      FOREIGN KEY (session_id) REFERENCES clearance_sessions(session_id) ON DELETE RESTRICT
    );

    CREATE TABLE IF NOT EXISTS clearance_approvals (
      approval_id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL,
      department_id INTEGER NOT NULL,
      reviewed_by INTEGER NULL,
      decision TEXT NOT NULL DEFAULT 'pending'
        CHECK (decision IN ('pending', 'approved', 'rejected', 'correction_required')),
      remarks TEXT,
      reviewed_at TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE (request_id, department_id),
      FOREIGN KEY (request_id) REFERENCES clearance_requests(request_id) ON DELETE CASCADE,
      FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE RESTRICT,
      FOREIGN KEY (reviewed_by) REFERENCES users(user_id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS clearance_documents (
      document_id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL,
      department_id INTEGER NULL,
      requirement_id INTEGER NULL,
      uploaded_by INTEGER NOT NULL,
      document_label TEXT NOT NULL,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (request_id) REFERENCES clearance_requests(request_id) ON DELETE CASCADE,
      FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE SET NULL,
      FOREIGN KEY (requirement_id) REFERENCES clearance_requirements(requirement_id) ON DELETE SET NULL,
      FOREIGN KEY (uploaded_by) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      notification_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      request_id INTEGER NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'info' CHECK (type IN ('info', 'success', 'warning', 'error')),
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
      FOREIGN KEY (request_id) REFERENCES clearance_requests(request_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      audit_id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_user_id INTEGER NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id INTEGER NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (actor_user_id) REFERENCES users(user_id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS personal_access_tokens (
      token_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS email_dispatches (
      dispatch_id INTEGER PRIMARY KEY AUTOINCREMENT,
      notification_id INTEGER NULL,
      sender_user_id INTEGER NOT NULL,
      sender_email TEXT NOT NULL,
      recipient_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'gmail_api',
      external_message_id TEXT NULL,
      status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed')),
      error_message TEXT NULL,
      sent_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (notification_id) REFERENCES notifications(notification_id) ON DELETE SET NULL,
      FOREIGN KEY (sender_user_id) REFERENCES users(user_id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_users_role ON users(role_id);
    CREATE INDEX IF NOT EXISTS idx_users_dept ON users(department_id);
    CREATE INDEX IF NOT EXISTS idx_students_dept ON students(department_id);
    CREATE INDEX IF NOT EXISTS idx_requests_student ON clearance_requests(student_id);
    CREATE INDEX IF NOT EXISTS idx_requests_status ON clearance_requests(overall_status);
    CREATE INDEX IF NOT EXISTS idx_approvals_request ON clearance_approvals(request_id);
    CREATE INDEX IF NOT EXISTS idx_approvals_dept_decision ON clearance_approvals(department_id, decision);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, is_read);
    CREATE INDEX IF NOT EXISTS idx_email_dispatches_notif ON email_dispatches(notification_id);
    CREATE INDEX IF NOT EXISTS idx_email_dispatches_sender ON email_dispatches(sender_user_id, sent_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
  `);
}

export async function initializeTidbSchema(db: AppQueryExecutor): Promise<void> {
  const statements = [
    `CREATE TABLE IF NOT EXISTS roles (
      role_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      role_name VARCHAR(64) NOT NULL UNIQUE,
      display_name VARCHAR(120) NOT NULL,
      description TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS departments (
      department_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      department_name VARCHAR(191) NOT NULL UNIQUE,
      department_code VARCHAR(32) NOT NULL UNIQUE,
      unit_type VARCHAR(32) NOT NULL,
      faculty VARCHAR(191) NULL,
      is_clearance_unit TINYINT(1) NOT NULL DEFAULT 1,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      location VARCHAR(255) NOT NULL,
      description TEXT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      CONSTRAINT chk_departments_unit_type CHECK (unit_type IN ('academic', 'administrative'))
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS users (
      user_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      role_id BIGINT UNSIGNED NOT NULL,
      department_id BIGINT UNSIGNED NULL,
      full_name VARCHAR(191) NOT NULL,
      email VARCHAR(191) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      account_status VARCHAR(24) NOT NULL DEFAULT 'active',
      last_login_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_users_role (role_id),
      INDEX idx_users_dept (department_id),
      CONSTRAINT chk_users_status CHECK (account_status IN ('active', 'inactive')),
      CONSTRAINT fk_users_role FOREIGN KEY (role_id) REFERENCES roles(role_id) ON DELETE RESTRICT,
      CONSTRAINT fk_users_dept FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS students (
      student_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT UNSIGNED NOT NULL UNIQUE,
      department_id BIGINT UNSIGNED NOT NULL,
      matric_number VARCHAR(64) NOT NULL UNIQUE,
      faculty VARCHAR(191) NOT NULL,
      programme VARCHAR(191) NOT NULL,
      level VARCHAR(64) NOT NULL,
      phone VARCHAR(64) NULL,
      entry_year VARCHAR(16) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_students_dept (department_id),
      CONSTRAINT fk_students_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
      CONSTRAINT fk_students_dept FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS clearance_sessions (
      session_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      session_name VARCHAR(120) NOT NULL UNIQUE,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      starts_at VARCHAR(32) NULL,
      ends_at VARCHAR(32) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS clearance_requirements (
      requirement_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      department_id BIGINT UNSIGNED NOT NULL,
      title VARCHAR(255) NOT NULL,
      description TEXT NOT NULL,
      clearance_type VARCHAR(120) NOT NULL DEFAULT 'All',
      requires_document TINYINT(1) NOT NULL DEFAULT 0,
      is_mandatory TINYINT(1) NOT NULL DEFAULT 1,
      is_active TINYINT(1) NOT NULL DEFAULT 1,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_req_dept (department_id),
      CONSTRAINT fk_req_dept FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS clearance_requests (
      request_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      reference_code VARCHAR(96) NOT NULL UNIQUE,
      student_id BIGINT UNSIGNED NOT NULL,
      session_id BIGINT UNSIGNED NOT NULL,
      clearance_type VARCHAR(120) NOT NULL,
      justification TEXT NOT NULL,
      student_notes TEXT NULL,
      overall_status VARCHAR(32) NOT NULL DEFAULT 'pending',
      submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      INDEX idx_requests_student (student_id),
      INDEX idx_requests_status (overall_status),
      CONSTRAINT chk_requests_status CHECK (overall_status IN ('pending', 'in_progress', 'correction_required', 'approved', 'rejected')),
      CONSTRAINT fk_requests_student FOREIGN KEY (student_id) REFERENCES students(student_id) ON DELETE CASCADE,
      CONSTRAINT fk_requests_session FOREIGN KEY (session_id) REFERENCES clearance_sessions(session_id) ON DELETE RESTRICT
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS clearance_approvals (
      approval_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      request_id BIGINT UNSIGNED NOT NULL,
      department_id BIGINT UNSIGNED NOT NULL,
      reviewed_by BIGINT UNSIGNED NULL,
      decision VARCHAR(32) NOT NULL DEFAULT 'pending',
      remarks TEXT NULL,
      reviewed_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_request_department (request_id, department_id),
      INDEX idx_approvals_request (request_id),
      INDEX idx_approvals_dept_decision (department_id, decision),
      CONSTRAINT chk_approvals_decision CHECK (decision IN ('pending', 'approved', 'rejected', 'correction_required')),
      CONSTRAINT fk_approvals_request FOREIGN KEY (request_id) REFERENCES clearance_requests(request_id) ON DELETE CASCADE,
      CONSTRAINT fk_approvals_dept FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE RESTRICT,
      CONSTRAINT fk_approvals_reviewer FOREIGN KEY (reviewed_by) REFERENCES users(user_id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS clearance_documents (
      document_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      request_id BIGINT UNSIGNED NOT NULL,
      department_id BIGINT UNSIGNED NULL,
      requirement_id BIGINT UNSIGNED NULL,
      uploaded_by BIGINT UNSIGNED NOT NULL,
      document_label VARCHAR(255) NOT NULL,
      original_name VARCHAR(255) NOT NULL,
      stored_name VARCHAR(191) NOT NULL UNIQUE,
      mime_type VARCHAR(120) NOT NULL,
      file_size BIGINT UNSIGNED NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_docs_request (request_id),
      CONSTRAINT fk_docs_request FOREIGN KEY (request_id) REFERENCES clearance_requests(request_id) ON DELETE CASCADE,
      CONSTRAINT fk_docs_dept FOREIGN KEY (department_id) REFERENCES departments(department_id) ON DELETE SET NULL,
      CONSTRAINT fk_docs_req FOREIGN KEY (requirement_id) REFERENCES clearance_requirements(requirement_id) ON DELETE SET NULL,
      CONSTRAINT fk_docs_user FOREIGN KEY (uploaded_by) REFERENCES users(user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS notifications (
      notification_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT UNSIGNED NOT NULL,
      request_id BIGINT UNSIGNED NULL,
      title VARCHAR(255) NOT NULL,
      message TEXT NOT NULL,
      type VARCHAR(24) NOT NULL DEFAULT 'info',
      is_read TINYINT(1) NOT NULL DEFAULT 0,
      read_at DATETIME NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_notifications_user (user_id, is_read),
      CONSTRAINT chk_notifications_type CHECK (type IN ('info', 'success', 'warning', 'error')),
      CONSTRAINT fk_notifications_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
      CONSTRAINT fk_notifications_req FOREIGN KEY (request_id) REFERENCES clearance_requests(request_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS audit_logs (
      audit_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      actor_user_id BIGINT UNSIGNED NULL,
      actor_name VARCHAR(191) NOT NULL,
      actor_role VARCHAR(64) NOT NULL,
      action VARCHAR(120) NOT NULL,
      target_type VARCHAR(64) NOT NULL,
      target_id BIGINT UNSIGNED NULL,
      details TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_audit_created (created_at),
      CONSTRAINT fk_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users(user_id) ON DELETE SET NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS system_settings (
      setting_key VARCHAR(120) PRIMARY KEY,
      setting_value TEXT NOT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS personal_access_tokens (
      token_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT UNSIGNED NOT NULL,
      token_hash VARCHAR(128) NOT NULL UNIQUE,
      expires_at DATETIME NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_tokens_user (user_id),
      CONSTRAINT fk_tokens_user FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

    `CREATE TABLE IF NOT EXISTS email_dispatches (
      dispatch_id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      notification_id BIGINT UNSIGNED NULL,
      sender_user_id BIGINT UNSIGNED NOT NULL,
      sender_email VARCHAR(191) NOT NULL,
      recipient_email VARCHAR(191) NOT NULL,
      subject VARCHAR(255) NOT NULL,
      provider VARCHAR(48) NOT NULL DEFAULT 'gmail_api',
      external_message_id VARCHAR(191) NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'sent',
      error_message TEXT NULL,
      sent_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_email_dispatches_notif (notification_id),
      INDEX idx_email_dispatches_sender (sender_user_id, sent_at),
      CONSTRAINT chk_email_dispatch_status CHECK (status IN ('sent', 'failed')),
      CONSTRAINT fk_email_notif FOREIGN KEY (notification_id) REFERENCES notifications(notification_id) ON DELETE SET NULL,
      CONSTRAINT fk_email_sender FOREIGN KEY (sender_user_id) REFERENCES users(user_id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  ];

  for (const stmt of statements) {
    await db.exec(stmt);
  }
}

// -----------------------------------------------------------------------------
// Shared Domain & Persistence Helpers (Async, Portable across SQLite & TiDB)
// -----------------------------------------------------------------------------
export async function upsertSystemSetting(
  db: AppQueryExecutor,
  key: string,
  value: string
): Promise<void> {
  const ts = nowUtc();
  if (db.dialect === 'tidb') {
    await db.run(
      `INSERT INTO system_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value), updated_at = VALUES(updated_at)`,
      [key, value, ts]
    );
  } else {
    await db.run(
      `INSERT OR REPLACE INTO system_settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)`,
      [key, value, ts]
    );
  }
}

export async function recalculateOverallStatus(
  db: AppQueryExecutor,
  requestId: number
): Promise<string> {
  const rows = await db.all<{ decision: string }>(
    'SELECT decision FROM clearance_approvals WHERE request_id = ?',
    [requestId]
  );

  if (rows.length === 0) {
    return 'pending';
  }

  const decisions = rows.map((r) => r.decision);
  let nextStatus = 'pending';

  if (decisions.includes('rejected')) {
    nextStatus = 'rejected';
  } else if (decisions.every((d) => d === 'approved')) {
    nextStatus = 'approved';
  } else if (decisions.includes('correction_required')) {
    nextStatus = 'correction_required';
  } else if (decisions.includes('approved')) {
    nextStatus = 'in_progress';
  } else {
    nextStatus = 'pending';
  }

  const ts = nowUtc();
  const completedAt = nextStatus === 'approved' ? ts : null;

  if (nextStatus === 'approved') {
    await db.run(
      `UPDATE clearance_requests
       SET overall_status = ?, completed_at = COALESCE(completed_at, ?), updated_at = ?
       WHERE request_id = ?`,
      [nextStatus, completedAt, ts, requestId]
    );
  } else {
    await db.run(
      `UPDATE clearance_requests
       SET overall_status = ?, completed_at = NULL, updated_at = ?
       WHERE request_id = ?`,
      [nextStatus, ts, requestId]
    );
  }

  return nextStatus;
}

export async function createNotification(
  db: AppQueryExecutor,
  params: {
    userId: number;
    requestId?: number | null;
    title: string;
    message: string;
    type?: 'info' | 'success' | 'warning' | 'error';
  }
): Promise<number> {
  const res = await db.run(
    `INSERT INTO notifications (user_id, request_id, title, message, type, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [
      params.userId,
      params.requestId ?? null,
      params.title,
      params.message,
      params.type ?? 'info',
      nowUtc(),
    ]
  );
  return res.insertId;
}

export async function createAuditLog(
  db: AppQueryExecutor,
  params: {
    actorUserId?: number | null;
    actorName: string;
    actorRole: string;
    action: string;
    targetType: string;
    targetId?: number | null;
    details: string;
  }
): Promise<void> {
  await db.run(
    `INSERT INTO audit_logs (actor_user_id, actor_name, actor_role, action, target_type, target_id, details, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      params.actorUserId ?? null,
      params.actorName,
      params.actorRole,
      params.action,
      params.targetType,
      params.targetId ?? null,
      params.details,
      nowUtc(),
    ]
  );
}

export async function getInstitutionSettings(
  db: AppQueryExecutor
): Promise<Record<string, string>> {
  const rows = await db.all<{ setting_key: string; setting_value: string }>(
    'SELECT setting_key, setting_value FROM system_settings'
  );

  const map: Record<string, string> = {
    institution_name: process.env.INSTITUTION_NAME || 'MIVA Open University, Abuja',
    institution_short: 'MIVA',
    institution_address: 'Plot 1059, O.P. Fingesi Street, Utako District, Abuja, Nigeria',
    registrar_name: 'Office of the Registrar',
    clearance_portal_title: 'Student Clearance Management Portal',
  };
  for (const row of rows) {
    map[row.setting_key] = row.setting_value;
  }
  return map;
}

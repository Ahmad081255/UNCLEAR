import { useState, type FormEvent } from 'react';
import {
  Eye,
  EyeOff,
  GraduationCap,
  Lock,
  Mail,
  UserPlus,
} from 'lucide-react';
import { ApiError, apiFetch, setAuthToken } from '../api.ts';
import type { AppMeta, StudentRecord, UserProfile } from '../types.ts';

interface AuthPagesProps {
  meta: AppMeta | null;
  onAuthenticated: (payload: {
    user: UserProfile;
    student: StudentRecord | null;
    unread_notifications: number;
  }) => void;
}

export function AuthPages({ meta, onAuthenticated }: AuthPagesProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [showDemoList, setShowDemoList] = useState(false);

  // Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginLoading, setLoginLoading] = useState(false);

  // Registration state
  const [fullName, setFullName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [matricNumber, setMatricNumber] = useState('');
  const [faculty, setFaculty] = useState(meta?.faculties?.[0] || 'School of Computing');
  const [departmentId, setDepartmentId] = useState<string>(
    meta?.academic_departments?.[0]?.department_id
      ? String(meta.academic_departments[0].department_id)
      : ''
  );
  const [programme, setProgramme] = useState('B.Sc. Software Engineering');
  const [level, setLevel] = useState('400 Level');
  const [phone, setPhone] = useState('');
  const [entryYear, setEntryYear] = useState('2023');
  const [regPassword, setRegPassword] = useState('');
  const [regPasswordConfirm, setRegPasswordConfirm] = useState('');
  const [regError, setRegError] = useState<string | null>(null);
  const [regFieldErrors, setRegFieldErrors] = useState<Record<string, string>>({});
  const [regLoading, setRegLoading] = useState(false);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setLoginError(null);
    setLoginLoading(true);

    try {
      const res = await apiFetch<{
        token: string;
        user: UserProfile;
        student: StudentRecord | null;
        unread_notifications: number;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: loginEmail.trim(),
          password: loginPassword,
        }),
      });

      setAuthToken(res.token);
      onAuthenticated({
        user: res.user,
        student: res.student,
        unread_notifications: res.unread_notifications,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setLoginError(err.message);
      } else {
        setLoginError('Unable to reach authentication service. Please try again.');
      }
    } finally {
      setLoginLoading(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setRegError(null);
    setRegFieldErrors({});
    setRegLoading(true);

    const selectedDeptId =
      departmentId ||
      (meta?.academic_departments?.[0]?.department_id
        ? String(meta.academic_departments[0].department_id)
        : '');

    try {
      const res = await apiFetch<{
        token: string;
        user: UserProfile;
        student: StudentRecord | null;
        unread_notifications: number;
      }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: regEmail.trim(),
          matric_number: matricNumber.trim(),
          faculty,
          department_id: Number(selectedDeptId),
          programme: programme.trim(),
          level,
          phone: phone.trim(),
          entry_year: entryYear.trim(),
          password: regPassword,
          password_confirmation: regPasswordConfirm,
        }),
      });

      setAuthToken(res.token);
      onAuthenticated({
        user: res.user,
        student: res.student,
        unread_notifications: res.unread_notifications,
      });
    } catch (err) {
      if (err instanceof ApiError) {
        setRegError(err.message);
        if (err.errors) {
          setRegFieldErrors(err.errors);
        }
      } else {
        setRegError('Registration failed. Please check your details and try again.');
      }
    } finally {
      setRegLoading(false);
    }
  }

  const demoAccounts = [
    { role: 'Student (Active & History)', email: 'abubakar.yusuf@miva.edu.ng' },
    { role: 'Student (Correction Required)', email: 'chinedu.okafor@miva.edu.ng' },
    { role: 'Software Eng. Officer', email: 'seng.officer@miva.edu.ng' },
    { role: 'University Library Officer', email: 'library.officer@miva.edu.ng' },
    { role: 'Bursary Unit Officer', email: 'bursary.officer@miva.edu.ng' },
    { role: 'Student Affairs Officer', email: 'studentaffairs.officer@miva.edu.ng' },
    { role: 'Academic Registry Officer', email: 'registry.officer@miva.edu.ng' },
    { role: 'System Administrator', email: 'admin@miva.edu.ng' },
  ];

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Institutional Bar */}
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-md bg-[#0F2544] text-white flex items-center justify-center shrink-0">
              <GraduationCap className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <span className="font-display font-bold text-base text-[#0F2544] tracking-tight block truncate">
                UniClear
              </span>
              <span className="text-xs text-slate-500 block truncate">
                {meta?.institution_name || 'MIVA Open University, Abuja'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`px-3.5 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'login'
                  ? 'bg-[#0F2544] text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => setMode('register')}
              className={`px-3.5 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                mode === 'register'
                  ? 'bg-teal-700 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              Student Registration
            </button>
          </div>
        </div>
      </header>

      {/* Main Split Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 lg:py-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Institutional Branding Column */}
          <section className="lg:col-span-5 bg-[#0F2544] text-white rounded-lg p-8 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-teal-300 tracking-wide mb-3">
                {meta?.institution_name || 'MIVA Open University, Abuja'}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold leading-tight mb-4 text-balance">
                Centralised University Student Clearance Portal
              </h1>
              <p className="text-sm text-slate-200 leading-relaxed">
                Official digital clearance portal for students, academic departments, and
                administrative clearance units.
              </p>
            </div>
          </section>

          {/* Right Form Column */}
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-lg p-6 sm:p-8">
            {mode === 'login' ? (
              <div>
                <div className="mb-6">
                  <h2 className="font-display text-xl font-bold text-slate-900">
                    Sign in to your account
                  </h2>
                  <p className="text-sm text-slate-600 mt-1">
                    Access your student, departmental officer, or administrator workspace.
                  </p>
                </div>

                {loginError && (
                  <div
                    role="alert"
                    className="mb-5 p-3.5 rounded-md bg-red-50 border border-red-200 text-sm text-red-800"
                  >
                    {loginError}
                  </div>
                )}

                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      University Email Address
                    </label>
                    <div className="relative">
                      <Mail
                        className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <input
                        id="login-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={loginEmail}
                        onChange={(e) => setLoginEmail(e.target.value)}
                        placeholder="name@miva.edu.ng"
                        className="w-full pl-9 pr-3 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-sm font-medium text-slate-700 mb-1.5"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock
                        className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                        aria-hidden="true"
                      />
                      <input
                        id="login-password"
                        type={showLoginPw ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-9 pr-10 py-2.5 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPw((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
                        aria-label={showLoginPw ? 'Hide password' : 'Show password'}
                      >
                        {showLoginPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <button
                      type="submit"
                      disabled={loginLoading}
                      className="px-5 py-2.5 bg-[#0F2544] hover:bg-[#16345E] text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {loginLoading ? 'Signing in...' : 'Sign In'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setMode('register')}
                      className="text-sm font-medium text-teal-700 hover:text-teal-800 hover:underline text-left sm:text-right"
                    >
                      New student? Register an account
                    </button>
                  </div>
                </form>

                {/* Non-Production Demo Reference Drawer (zero passwords embedded in JS) */}
                {meta?.demo_mode && (
                  <div className="mt-8 pt-6 border-t border-slate-200">
                    <div className="flex items-center justify-between gap-4">
                      <div>
                        <h3 className="text-xs font-semibold text-slate-700">
                          Local Development Demo Accounts
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Click an account to fill the email field. Password is documented in{' '}
                          <span className="font-mono">README.md</span>.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowDemoList((v) => !v)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                      >
                        {showDemoList ? 'Hide List' : 'View Demo Emails'}
                      </button>
                    </div>

                    {showDemoList && (
                      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {demoAccounts.map((acc) => (
                          <button
                            key={acc.email}
                            type="button"
                            onClick={() => setLoginEmail(acc.email)}
                            className="text-left p-2.5 rounded-md border border-slate-200 hover:border-teal-600 hover:bg-slate-50 transition-colors"
                          >
                            <div className="text-xs font-semibold text-slate-900">{acc.role}</div>
                            <div className="text-xs font-mono text-slate-600 truncate mt-0.5">
                              {acc.email}
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div>
                <div className="mb-6 flex items-start justify-between gap-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900">
                      Student Account Registration
                    </h2>
                    <p className="text-sm text-slate-600 mt-1">
                      Register your academic profile to initiate and track university clearance.
                    </p>
                  </div>
                  <UserPlus className="w-5 h-5 text-teal-700 shrink-0 mt-1" aria-hidden="true" />
                </div>

                {regError && (
                  <div
                    role="alert"
                    className="mb-5 p-3.5 rounded-md bg-red-50 border border-red-200 text-sm text-red-800"
                  >
                    {regError}
                  </div>
                )}

                <form onSubmit={handleRegister} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Full Name <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="e.g. Abubakar Abubakar Yusuf"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                      />
                      {regFieldErrors.full_name && (
                        <p className="text-xs text-red-600 mt-1">{regFieldErrors.full_name}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        University Email <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="email"
                        required
                        value={regEmail}
                        onChange={(e) => setRegEmail(e.target.value)}
                        placeholder="student@miva.edu.ng"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                      />
                      {regFieldErrors.email && (
                        <p className="text-xs text-red-600 mt-1">{regFieldErrors.email}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Matriculation Number <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={matricNumber}
                        onChange={(e) => setMatricNumber(e.target.value)}
                        placeholder="e.g. 2023/A/SENG/0201"
                        className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                      />
                      {regFieldErrors.matric_number && (
                        <p className="text-xs text-red-600 mt-1">{regFieldErrors.matric_number}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Faculty / School <span className="text-red-600">*</span>
                      </label>
                      <select
                        value={faculty}
                        onChange={(e) => setFaculty(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-700"
                      >
                        {(meta?.faculties || ['School of Computing']).map((fac) => (
                          <option key={fac} value={fac}>
                            {fac}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Academic Department <span className="text-red-600">*</span>
                      </label>
                      <select
                        required
                        value={
                          departmentId ||
                          (meta?.academic_departments?.[0]?.department_id
                            ? String(meta.academic_departments[0].department_id)
                            : '')
                        }
                        onChange={(e) => setDepartmentId(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-700"
                      >
                        {(meta?.academic_departments || []).map((dept) => (
                          <option key={dept.department_id} value={dept.department_id}>
                            {dept.department_name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Degree Programme <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={programme}
                        onChange={(e) => setProgramme(e.target.value)}
                        placeholder="e.g. B.Sc. Software Engineering"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                      />
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Academic Level <span className="text-red-600">*</span>
                      </label>
                      <select
                        value={level}
                        onChange={(e) => setLevel(e.target.value)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white focus:outline-none focus:border-teal-700"
                      >
                        <option value="100 Level">100 Level</option>
                        <option value="200 Level">200 Level</option>
                        <option value="300 Level">300 Level</option>
                        <option value="400 Level">400 Level</option>
                        <option value="500 Level">500 Level</option>
                        <option value="Graduated / Alumni">Graduated / Alumni</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Phone Number / Entry Year
                      </label>
                      <div className="grid grid-cols-3 gap-2">
                        <input
                          type="tel"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="+234 80..."
                          className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                        />
                        <input
                          type="text"
                          value={entryYear}
                          onChange={(e) => setEntryYear(e.target.value)}
                          placeholder="2023"
                          className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Password <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        placeholder="Minimum 8 characters"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                      />
                      {regFieldErrors.password && (
                        <p className="text-xs text-red-600 mt-1">{regFieldErrors.password}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Confirm Password <span className="text-red-600">*</span>
                      </label>
                      <input
                        type="password"
                        required
                        minLength={8}
                        value={regPasswordConfirm}
                        onChange={(e) => setRegPasswordConfirm(e.target.value)}
                        placeholder="Re-enter password"
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:border-teal-700"
                      />
                      {regFieldErrors.password_confirmation && (
                        <p className="text-xs text-red-600 mt-1">
                          {regFieldErrors.password_confirmation}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="pt-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                    <button
                      type="submit"
                      disabled={regLoading}
                      className="px-5 py-2.5 bg-teal-700 hover:bg-teal-800 text-white text-sm font-semibold rounded-md transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {regLoading ? 'Creating Account...' : 'Create Student Account'}
                    </button>

                    <button
                      type="button"
                      onClick={() => setMode('login')}
                      className="text-sm font-medium text-slate-600 hover:text-slate-900 hover:underline text-left sm:text-right"
                    >
                      Already registered? Sign in
                    </button>
                  </div>
                </form>
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

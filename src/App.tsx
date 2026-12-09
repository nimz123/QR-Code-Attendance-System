import React, { useState, useEffect } from 'react';
import AboutUs from './components/AboutUs';
import { AuthUser } from './types';
import TeacherDashboard from './components/teacher/TeacherDashboard';
import LoginPage from './components/LoginPage';
import AdminDashboard from './components/admin/AdminDashboard';
import StudentAttendanceHistory from './components/StudentAttendanceHistory';
import { apiFetch } from './lib/api';
import {
  Sun,
  Moon,
  Lock,
  Unlock,
  Clock,
  Settings,
  Eye,
  EyeOff,
  LoaderCircle,
  Info,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

type ViewName =
  | 'login'
  | 'admin'
  | 'teacher'
  | 'my-attendance'
  | 'about';

type ExtendedAuthUser = AuthUser & {
  isVerified?: boolean;
};

function roleView(role: AuthUser['role']): ViewName {
  if (role === 'admin') return 'admin';
  if (role === 'teacher') return 'teacher';
  return 'my-attendance';
}

function normalizeAuthUser(
  user: Partial<ExtendedAuthUser> & { role: AuthUser['role']; name: string }
): ExtendedAuthUser {
  const cleanName = String(user.name || user.username || '').trim();
  const cleanUsername = String(user.username || cleanName).trim();

  return {
    ...user,
    id: String(user.id || cleanUsername || cleanName).trim(),
    name: cleanName,
    username: cleanUsername,
    role: user.role,
  };
}

// Only what is needed to show the right screen on reload; everything else comes from the server
function saveSession({ id, name, username, role }: ExtendedAuthUser) {
  localStorage.setItem('authUser', JSON.stringify({ id, name, username, role }));
}

function DarkModeToggle() {
  const [isDarkMode, setIsDarkMode] = useState(() => {
    return (
      localStorage.getItem('theme') === 'dark' ||
      (!('theme' in localStorage) &&
        window.matchMedia('(prefers-color-scheme: dark)').matches)
    );
  });

  useEffect(() => {
    const root = document.documentElement;

    if (isDarkMode) {
      root.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  }, [isDarkMode]);

  return (
    <button
      id="theme-toggle-btn"
      type="button"
      onClick={() => setIsDarkMode((prev) => !prev)}
      className="p-2.5 rounded-xl bg-gray-100 dark:bg-gray-800 text-gray-800 dark:text-gray-100 border border-gray-300 dark:border-gray-700 hover:bg-gray-200 dark:hover:bg-gray-700 transition-all cursor-pointer flex items-center justify-center shrink-0 shadow-sm"
      title={isDarkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
      aria-label="Toggle Theme"
    >
      {isDarkMode ? (
        <Sun
          size={18}
          className="text-amber-400 fill-amber-400 shrink-0 block"
        />
      ) : (
        <Moon
          size={18}
          className="text-slate-700 dark:text-slate-200 fill-slate-700 shrink-0 block"
        />
      )}
    </button>
  );
}

export default function App() {
  const [authUser, setAuthUser] = useState<ExtendedAuthUser | null>(() => {
    try {
      const savedUser = localStorage.getItem('authUser');
      if (!savedUser) return null;
      return normalizeAuthUser(JSON.parse(savedUser));
    } catch (e) {
      return null;
    }
  });

  const [currentView, setCurrentView] = useState<ViewName>(() => {
    try {
      const savedUser = localStorage.getItem('authUser');
      if (savedUser) {
        const user = JSON.parse(savedUser);
        return roleView(user.role);
      }
    } catch (e) {}
    return 'login';
  });

  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [newTeacherUsername, setNewTeacherUsername] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSavingSecurity, setIsSavingSecurity] = useState(false);

  const [currentTime, setCurrentTime] = useState(new Date());

  const clearSession = () => {
    localStorage.removeItem('authUser');
    localStorage.removeItem('token');
    setAuthUser(null);
    setIsSettingsOpen(false);
    setCurrentPassword('');
    setNewPassword('');
    setNewTeacherUsername('');
    setShowPassword(false);
    setCurrentView('login');
  };

  useEffect(() => {
    window.addEventListener('session-expired', clearSession);
    return () => window.removeEventListener('session-expired', clearSession);
  }, []);

  useEffect(() => {
    let active = true;

    const initializeAuth = async () => {
      try {
        const token = localStorage.getItem('token');
        if (!token) {
          if (authUser) clearSession();
          return;
        }

        const { ok, status, data } = await apiFetch('/api/auth/me');
        if (!active) return;
        if (status === 404) {
          clearSession(); // the account was deleted
          return;
        }

        if (!ok || !data?.success || !data?.user) {
          return;
        }

        const normalized = normalizeAuthUser(data.user);
        setAuthUser(normalized);
        saveSession(normalized);
        setCurrentView(roleView(normalized.role));
      } catch (error) {
        console.error('Failed to restore session:', error);
      }
    };

    initializeAuth();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);

    return () => window.clearInterval(timer);
  }, []);

  const handleLoginSuccess = (
    user: Partial<ExtendedAuthUser> & { role: AuthUser['role']; name: string }
  ) => {
    const normalized = normalizeAuthUser(user);
    setAuthUser(normalized);
    saveSession(normalized);
    setCurrentView(roleView(normalized.role));
  };

  const handleLogOut = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (error) {
      console.error('Logout error:', error);
    } finally {
      clearSession();
    }
  };

  const openSecuritySettings = () => {
    if (authUser?.role !== 'teacher') return;

    setNewTeacherUsername(authUser.username || '');
    setCurrentPassword('');
    setNewPassword('');
    setShowPassword(false);
    setIsSettingsOpen(true);
  };

  const handleSaveProfile = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    if (authUser?.role !== 'teacher') return;

    const trimmedUsername = newTeacherUsername.trim();
    const passwordToSave = newPassword;

    if (!trimmedUsername) {
      alert('Please enter a username.');
      return;
    }

    if (passwordToSave && passwordToSave.length < 6) {
      alert('New password must be at least 6 characters.');
      return;
    }

    setIsSavingSecurity(true);

    try {
      const { ok, data } = await apiFetch('/api/teacher/me', {
        method: 'PUT',
        body: JSON.stringify({
          username: trimmedUsername,
          currentPassword,
          newPassword: passwordToSave,
        }),
      });

      if (!ok || !data?.success) {
        alert(data?.error || 'Failed to save security settings.');
        return;
      }

      const savedUsername = data.teacher?.username || trimmedUsername;

      setAuthUser((prev) => {
        if (!prev || prev.role !== 'teacher') return prev;

        return normalizeAuthUser({
          ...prev,
          username: savedUsername,
        });
      });

      setIsSettingsOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setShowPassword(false);

      alert(
        'Security settings updated successfully. Use your new credentials the next time you log in.'
      );
    } catch (error) {
      console.error('Security settings error:', error);
      alert('An error occurred while saving security settings.');
    } finally {
      setIsSavingSecurity(false);
    }
  };

  const isTeacher = authUser?.role === 'teacher';
  const isStudent = authUser?.role === 'student';
  const isPublicView =
    currentView === 'login' ||
    currentView === 'about';

  return (
    <div
      id="app-root-container"
      className={`min-h-screen text-gray-800 dark:text-gray-100 font-sans flex flex-col antialiased transition-colors ${
        isPublicView
          ? 'bg-cover bg-center bg-no-repeat bg-fixed'
          : 'bg-gray-50/70 dark:bg-gray-950'
      }`}
      style={
        isPublicView
          ? {
              backgroundImage: `url('/900332001_2170304707029405_3282073779059589943_n.jpg')`,
            }
          : {}
      }
    >
      <header
        id="app-navbar"
        className={`border-b border-gray-100/20 dark:border-gray-800/25 py-3 px-3 sm:px-6 sticky top-0 z-40 backdrop-blur-md transition-colors ${
          isPublicView
            ? 'bg-white/85 dark:bg-gray-900/85 shadow-sm'
            : 'bg-white dark:bg-gray-900 shadow-sm'
        }`}
      >
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-3">
          {/* TOP ROW FOR MOBILE: LOGO & CLOCK */}
          <div className="w-full md:w-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="bg-white/10 p-1 rounded-xl border border-gray-200 dark:border-gray-700 flex items-center justify-center shrink-0">
                <img
                  src="/Ctulogo.jpg"
                  alt="CTU Logo"
                  className="w-8 h-8 sm:w-10 sm:h-10 object-contain rounded-lg"
                />
              </div>

              <div>
                <span className="font-display font-black text-xs sm:text-sm text-gray-900 dark:text-white tracking-tight block leading-tight">
                  EDULECTRICAL-ATTENDANCE-SYSTEM
                </span>

                <div className="flex items-center gap-1.5 mt-0.5">
                  <span className="w-1.5 h-1.5 bg-green-500 rounded-full animate-pulse" />
                  <span className="text-[9px] sm:text-[10px] text-gray-400 dark:text-gray-500 font-mono tracking-wider font-semibold uppercase">
                    System Live
                  </span>
                </div>
              </div>
            </div>

            {/* CLOCK WIDGET FOR MOBILE */}
            <div
              id="live-clock-widget-mobile"
              className="flex md:hidden items-center gap-1.5 bg-gray-50/90 dark:bg-gray-800/90 border border-gray-200 dark:border-gray-700 rounded-xl px-2.5 py-1 text-[11px] text-gray-600 dark:text-gray-300 font-mono font-medium shadow-xs"
            >
              <Clock
                size={12}
                className="text-indigo-600 dark:text-indigo-400 animate-pulse shrink-0"
              />
              <strong className="text-gray-900 dark:text-gray-100 font-bold">
                {currentTime.toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  hour12: true,
                })}
              </strong>
            </div>
          </div>

          {/* CLOCK WIDGET FOR DESKTOP */}
          <div
            id="live-clock-widget-desktop"
            className="hidden md:flex items-center gap-2 bg-gray-50/90 dark:bg-gray-800/90 border border-gray-200 dark:border-gray-700 rounded-xl px-3 py-1 text-xs text-gray-600 dark:text-gray-300 font-mono font-medium shadow-xs"
          >
            <Clock
              size={14}
              className="text-indigo-600 dark:text-indigo-400 animate-pulse shrink-0"
            />
            <span>Time:</span>
            <strong className="text-gray-900 dark:text-gray-100 font-bold">
              {currentTime.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: true,
              })}
            </strong>
          </div>

          {/* NAVIGATION BUTTONS & ACTIONS */}
          <div className="w-full md:w-auto flex items-center justify-center sm:justify-end gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setCurrentView('about')}
              className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer ${
                currentView === 'about'
                  ? 'bg-indigo-600 text-white'
                  : 'bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-100 dark:hover:bg-indigo-900'
              }`}
            >
              <Info size={14} />
              <span>About Us</span>
            </button>

            <DarkModeToggle />

            <div className="flex items-center gap-1 bg-gray-100/90 dark:bg-gray-800/90 p-1 rounded-xl border border-gray-200 dark:border-gray-700">
              <button
                id="switch-to-dashboard-btn"
                type="button"
                onClick={() =>
                  setCurrentView(
                    authUser ? roleView(authUser.role) : 'login'
                  )
                }
                className={`flex items-center gap-1 px-3 py-2 rounded-lg text-xs font-bold transition-all duration-150 cursor-pointer ${
                  currentView !== 'about'
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-gray-500 dark:text-gray-400 hover:text-indigo-600 dark:hover:text-indigo-400'
                }`}
              >
                {authUser ? <Unlock size={14} /> : <Lock size={14} />}
                <span>
                  {authUser
                    ? isTeacher
                      ? 'Dashboard'
                      : isStudent
                        ? 'My Attendance'
                        : 'Admin'
                    : 'Sign In'}
                </span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <main
        id="app-main-workspace"
        className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8 flex flex-col justify-center items-center"
      >
        <AnimatePresence mode="wait">
          {currentView === 'about' && (
            <motion.div
              key="about-view"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.2 }}
              className="w-full"
            >
              <AboutUs
                onBackToHome={() => setCurrentView(authUser ? roleView(authUser.role) : 'login')}
              />
            </motion.div>
          )}

          {currentView === 'login' && (
            <motion.div
              key="login-view"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.2 }}
              className="w-full max-w-xl my-auto"
            >
              <LoginPage onLoginSuccess={(user) => handleLoginSuccess(user)} />
            </motion.div>
          )}

          {currentView === 'admin' && authUser?.role === 'admin' && (
            <motion.div
              key="admin-view"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.2 }}
              className="w-full"
            >
              <AdminDashboard onLogout={handleLogOut} />
            </motion.div>
          )}

          {currentView === 'my-attendance' &&
            authUser?.role === 'student' && (
              <motion.div
                key="student-history-view"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                transition={{ duration: 0.2 }}
                className="w-full"
              >
                <StudentAttendanceHistory
                  studentName={authUser.name}
                  onLogOut={handleLogOut}
                />
              </motion.div>
            )}

          {currentView === 'teacher' && authUser?.role === 'teacher' && (
            <motion.div
              key="teacher-dashboard-view"
              initial={{ opacity: 0, y: 15 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -15 }}
              transition={{ duration: 0.2 }}
              className="relative w-full"
            >
              <div className="flex items-center justify-end mb-4">
                <button
                  id="btn-settings-pin"
                  type="button"
                  onClick={openSecuritySettings}
                  className="flex items-center gap-1.5 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:text-indigo-600 dark:hover:text-indigo-400 px-3.5 py-2 rounded-xl text-xs font-bold transition shadow-xs cursor-pointer"
                >
                  <Settings size={14} />
                  <span>Configure Security</span>
                </button>
              </div>

              <TeacherDashboard
                onLogOut={handleLogOut}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* ===================== TEACHER SECURITY MODAL ===================== */}

      <AnimatePresence>
        {isSettingsOpen && authUser?.role === 'teacher' && (
          <div
            id="settings-modal-overlay"
            className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white dark:bg-gray-900 rounded-3xl max-w-md w-full p-6 sm:p-8 shadow-2xl border border-gray-100 dark:border-gray-800 space-y-6"
            >
              <div className="flex justify-between items-center border-b border-gray-100 dark:border-gray-800 pb-4">
                <div>
                  <h3 className="text-xl font-extrabold text-gray-900 dark:text-white tracking-tight">
                    Configure Security
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                    Change your login credentials without changing your profile name.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isSavingSecurity}
                  onClick={() => setIsSettingsOpen(false)}
                  className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 p-1 transition cursor-pointer font-bold disabled:opacity-50"
                  aria-label="Close settings"
                >
                  ✕
                </button>
              </div>

              <form onSubmit={handleSaveProfile} className="space-y-5">
                <div className="space-y-2">
                  <label
                    htmlFor="settings-teacher-username"
                    className="text-xs font-bold text-gray-500 uppercase tracking-wider block"
                  >
                    LOGIN USERNAME
                  </label>

                  <input
                    id="settings-teacher-username"
                    type="text"
                    autoComplete="username"
                    required
                    maxLength={100}
                    placeholder="Enter new username"
                    value={newTeacherUsername}
                    onChange={(e) => setNewTeacherUsername(e.target.value)}
                    disabled={isSavingSecurity}
                    className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 text-sm font-bold text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600 transition disabled:opacity-60"
                  />
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="settings-current-password"
                    className="text-xs font-bold text-gray-500 uppercase tracking-wider block"
                  >
                    CURRENT PASSWORD
                  </label>

                  <input
                    id="settings-current-password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    disabled={isSavingSecurity}
                    className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 text-sm font-bold text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600 transition font-mono disabled:opacity-60"
                  />
                </div>

                <div className="space-y-2">
                  <label
                    htmlFor="settings-new-password"
                    className="text-xs font-bold text-gray-500 uppercase tracking-wider block"
                  >
                    NEW PASSWORD (OPTIONAL)
                  </label>

                  <div className="relative">
                    <input
                      id="settings-new-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      minLength={6}
                      maxLength={128}
                      placeholder="Leave blank to keep current password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      disabled={isSavingSecurity}
                      className="w-full bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl px-4 py-3 pr-12 text-sm font-bold text-gray-900 dark:text-white focus:outline-none focus:border-indigo-600 transition font-mono disabled:opacity-60"
                    />

                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      disabled={isSavingSecurity}
                      className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 cursor-pointer disabled:opacity-50"
                      title={showPassword ? 'Hide Password' : 'Show Password'}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? (
                        <EyeOff size={18} />
                      ) : (
                        <Eye size={18} />
                      )}
                    </button>
                  </div>

                  <p className="text-[11px] text-gray-400">
                    Use at least 6 characters. Leave blank if you do not want to change your password.
                  </p>
                </div>

                <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-100 dark:border-gray-800">
                  <button
                    id="btn-cancel-settings"
                    type="button"
                    disabled={isSavingSecurity}
                    onClick={() => setIsSettingsOpen(false)}
                    className="px-5 py-2.5 text-xs font-bold text-gray-600 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-xl transition cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>

                  <button
                    id="btn-save-settings"
                    type="submit"
                    disabled={isSavingSecurity}
                    className="flex items-center justify-center gap-2 px-6 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-md transition cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    {isSavingSecurity && (
                      <LoaderCircle size={14} className="animate-spin" />
                    )}
                    {isSavingSecurity ? 'Saving...' : 'Save Changes'}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <footer
        id="app-footer"
        className={`border-t border-gray-100/20 dark:border-gray-800/25 py-6 px-4 mt-12 text-center text-xs text-gray-600 dark:text-gray-300 transition-colors ${
          isPublicView
            ? 'bg-white/85 dark:bg-gray-900/85 backdrop-blur-md'
            : 'bg-white dark:bg-gray-900'
        }`}
      >
        <p className="font-medium">
          &copy; {new Date().getFullYear()} CTU Pinamungajan Campus &bull; Edulectrical Attendance System
        </p>
      </footer>
    </div>
  );
}
import { EyeOff, Eye, Search } from 'lucide-react';
import { teacherPhoto } from '../photoSync';
import type { AdminDashboardState } from './useAdminDashboard';

export default function TeachersStep({ state }: { state: AdminDashboardState }) {
  const {
    handleCreateTeacherPortal,
    teacherFullName,
    setTeacherFullName,
    teacherUsername,
    setTeacherUsername,
    teacherEmail,
    setTeacherEmail,
    showTeacherPassword,
    teacherPassword,
    setTeacherPassword,
    setShowTeacherPassword,
    loading,
    filteredTeachers,
    fetchAdminState,
    teacherSearch,
    setTeacherSearch,
    resetRequests,
    setActiveResetFormId,
    saveChange,
    teachers,
    activeResetFormId,
    showResetPasswords,
    resetNewPasswords,
    setResetNewPasswords,
    setShowResetPasswords,
    showResetRetypePasswords,
    resetRetypePasswords,
    setResetRetypePasswords,
    setShowResetRetypePasswords,
    applyAdminNewPasswordToTeacher,
    classes,
    setInspectedProfile,
    handleDeleteTeacherAccount
  } = state;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
      <form
        onSubmit={handleCreateTeacherPortal}
        className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4"
      >
        <h2 className="text-base font-bold text-indigo-400">Create Teacher Account Portal</h2>

        <div>
          <label className="text-slate-300 font-bold block mb-1">Teacher Full Name</label>
          <input
            type="text"
            value={teacherFullName}
            onChange={(e) => setTeacherFullName(e.target.value)}
            placeholder="e.g. Juan Dela Cruz"
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-slate-300 font-bold block mb-1">Username</label>
            <input
              type="text"
              value={teacherUsername}
              onChange={(e) => setTeacherUsername(e.target.value)}
              placeholder="e.g. Juan Dela Cruz"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
            />
          </div>
          <div>
            <label className="text-slate-300 font-bold block mb-1">Email Address</label>
            <input
              type="email"
              value={teacherEmail}
              onChange={(e) => setTeacherEmail(e.target.value)}
              placeholder="teacher@edu.com"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
            />
          </div>
        </div>

        <div>
          <label className="text-slate-300 font-bold block mb-1">Password</label>
          <div className="relative">
            <input
              type={showTeacherPassword ? 'text' : 'password'}
              value={teacherPassword}
              onChange={(e) => setTeacherPassword(e.target.value)}
              placeholder="e.g. 12345"
              className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
            />
            <button
              type="button"
              onClick={() => setShowTeacherPassword((prev) => !prev)}
              title={showTeacherPassword ? 'Hide password' : 'Show password'}
              className="absolute right-3 top-2.5 text-slate-400 hover:text-white cursor-pointer"
            >
              {showTeacherPassword ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition cursor-pointer"
        >
          {loading ? 'Creating...' : 'Create Teacher Portal'}
        </button>
      </form>

      <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-white">
            View Registered Teachers ({filteredTeachers.length})
          </h2>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => fetchAdminState()}
              className="px-2.5 py-1 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 text-indigo-300 border border-indigo-500/30 text-[11px] font-bold cursor-pointer transition"
            >
              Sync
            </button>
            <span className="text-[11px] text-slate-400">Click teacher to inspect or delete</span>
          </div>
        </div>

        <div className="relative">
          <Search size={14} className="absolute left-3.5 top-2.5 text-slate-400" />
          <input
            type="text"
            value={teacherSearch}
            onChange={(e) => setTeacherSearch(e.target.value)}
            placeholder="Search teacher name, username, or email..."
            className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
          />
        </div>

        <div className="bg-[#0d1222] border border-white/10 rounded-2xl p-4 space-y-3 text-xs text-white">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-black text-sm">Teacher Password Reset Requests</h3>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 font-bold text-[11px]">
                {resetRequests.filter((r) => r.status === 'PENDING').length} Pending
              </span>
              {resetRequests.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (!window.confirm('Delete all teacher password reset requests?')) return;
                    setActiveResetFormId(null);
                    saveChange('/api/admin/teacher-resets', 'DELETE');
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 font-bold text-[11px] cursor-pointer"
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {resetRequests.length === 0 ? (
            <p className="text-slate-400">No teacher password reset requests yet.</p>
          ) : (
            resetRequests.map((req) => {
              const photo = teacherPhoto(teachers.find((t) => t.id === req.teacherId));
              const showPasswordInputs = activeResetFormId === req.id;

              return (
                <div
                  key={req.id}
                  className="flex flex-col gap-3 py-3.5 border-t border-white/10 first:border-t-0"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="shrink-0 space-y-1 text-center">
                        <p className="text-[10px] font-bold uppercase tracking-wider text-indigo-300">
                          Teacher Photo
                        </p>
                        {photo ? (
                          <img
                            src={photo}
                            alt={`${req.username} verification photo`}
                            className="w-12 h-12 rounded-full object-cover border-2 border-indigo-400 mx-auto"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-full bg-indigo-600/30 border border-indigo-400/50 flex items-center justify-center text-sm font-black text-indigo-200 mx-auto">
                            {String(req.username || 'T').charAt(0).toUpperCase()}
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 space-y-1">
                        <p className="font-bold text-white text-sm">
                          {req.username}{' '}
                          <span
                            className={`text-[11px] uppercase ${
                              req.status === 'DONE'
                                ? 'text-emerald-400'
                                : req.status === 'REJECTED'
                                ? 'text-amber-400'
                                : 'text-indigo-300'
                            }`}
                          >
                            ({req.status})
                          </span>
                        </p>

                        <p className="text-[11px] text-slate-300">
                          <span className="font-bold text-slate-400">Email Address:</span>{' '}
                          {req.email ? (
                            <span className="text-indigo-200 font-mono">{req.email}</span>
                          ) : (
                            <span className="text-rose-300 italic">
                              No email address on record
                            </span>
                          )}
                        </p>

                        {req.note && (
                          <p className="text-slate-400 text-[11px]">Note: {req.note}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {req.status === 'PENDING' && (
                        <>
                          <button
                            type="button"
                            onClick={() => setActiveResetFormId(req.id)}
                            className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              saveChange(`/api/admin/teacher-resets/${req.id}`, 'PUT', {
                                status: 'REJECTED'
                              });
                              if (activeResetFormId === req.id) setActiveResetFormId(null);
                            }}
                            className="px-2.5 py-1 rounded-lg bg-amber-600/80 hover:bg-amber-600 text-white font-bold cursor-pointer"
                          >
                            Reject
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          saveChange(`/api/admin/teacher-resets/${req.id}`, 'DELETE')
                        }
                        className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold cursor-pointer"
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {showPasswordInputs && (
                    <div className="bg-[#131b2e] border border-indigo-500/30 rounded-xl p-3 space-y-2.5">
                      <p className="text-[11px] font-bold text-emerald-300">
                        Set New Password &amp; Retype Password for {req.username} (Old password
                        will no longer open)
                      </p>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div className="relative">
                          <input
                            type={showResetPasswords[req.id] ? 'text' : 'password'}
                            value={resetNewPasswords[req.id] || ''}
                            onChange={(e) =>
                              setResetNewPasswords((prev) => ({
                                ...prev,
                                [req.id]: e.target.value
                              }))
                            }
                            placeholder="New password"
                            className="w-full pl-3 pr-9 py-2 rounded-xl bg-[#0b101d] border border-slate-700 text-white text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setShowResetPasswords((prev) => ({
                                ...prev,
                                [req.id]: !prev[req.id]
                              }))
                            }
                            title={showResetPasswords[req.id] ? 'Hide password' : 'Show password'}
                            className="absolute right-2.5 top-2 text-slate-400 hover:text-white cursor-pointer"
                          >
                            {showResetPasswords[req.id] ? (
                              <EyeOff size={14} />
                            ) : (
                              <Eye size={14} />
                            )}
                          </button>
                        </div>

                        <div className="relative">
                          <input
                            type={showResetRetypePasswords[req.id] ? 'text' : 'password'}
                            value={resetRetypePasswords[req.id] || ''}
                            onChange={(e) =>
                              setResetRetypePasswords((prev) => ({
                                ...prev,
                                [req.id]: e.target.value
                              }))
                            }
                            placeholder="Retype password again"
                            className="w-full pl-3 pr-9 py-2 rounded-xl bg-[#0b101d] border border-slate-700 text-white text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setShowResetRetypePasswords((prev) => ({
                                ...prev,
                                [req.id]: !prev[req.id]
                              }))
                            }
                            title={
                              showResetRetypePasswords[req.id]
                                ? 'Hide password'
                                : 'Show password'
                            }
                            className="absolute right-2.5 top-2 text-slate-400 hover:text-white cursor-pointer"
                          >
                            {showResetRetypePasswords[req.id] ? (
                              <EyeOff size={14} />
                            ) : (
                              <Eye size={14} />
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() =>
                            applyAdminNewPasswordToTeacher(
                              req,
                              resetNewPasswords[req.id] || '',
                              resetRetypePasswords[req.id] || ''
                            )
                          }
                          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs cursor-pointer transition"
                        >
                          Save New Password
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
          {filteredTeachers.length === 0 ? (
            <p className="text-slate-500 italic py-6 text-center">No registered teachers found.</p>
          ) : (
            filteredTeachers.map((t) => {
              const tImg = teacherPhoto(t);
              const tName = t.name || t.username || 'Teacher';
              const tSecs = [
                ...new Set(classes.filter((c) => c.teacherId === t.id).map((c) => c.section.name))
              ];

              return (
                <div
                  key={t.id}
                  onClick={() => setInspectedProfile({ kind: 'teacher', data: t })}
                  className="bg-[#131b2e] border border-slate-700/60 hover:border-indigo-400/60 rounded-xl p-3.5 flex items-center justify-between gap-3 cursor-pointer transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {tImg ? (
                      <img
                        src={tImg}
                        alt={tName}
                        className="w-11 h-11 rounded-full object-cover border border-indigo-400/60 shrink-0"
                      />
                    ) : (
                      <div className="w-11 h-11 rounded-full bg-indigo-600/30 flex items-center justify-center font-bold text-indigo-300 shrink-0">
                        {tName.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="font-bold text-white text-sm truncate">{tName}</p>
                      <p className="text-[11px] text-indigo-300 truncate">
                        @{t.username || tName}
                        {tSecs.length > 0
                          ? ` • Sections: ${tSecs.join(', ')}`
                          : ''}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteTeacherAccount(t);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[11px] font-bold shrink-0 cursor-pointer transition"
                  >
                    Delete
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

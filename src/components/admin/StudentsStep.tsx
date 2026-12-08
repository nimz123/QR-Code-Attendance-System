import {
  StudentRequestCountBadge,
  findRequestForStudent,
  StudentNameExclamationBadge
} from '../StudentRecoveryBadge';
import { Search } from 'lucide-react';
import { verifiedStudentPhoto } from './shared';
import type { AdminDashboardState } from './useAdminDashboard';

export default function StudentsStep({ state }: { state: AdminDashboardState }) {
  const {
    handleCreateStudentVerification,
    newStudentName,
    setNewStudentName,
    newStudentEmail,
    setNewStudentEmail,
    loading,
    filteredEnrolledStudents,
    pendingStudentRequestCount,
    enrolledStudentSearch,
    setEnrolledStudentSearch,
    selectedStudentId,
    studentRecoveryRequests,
    setSelectedStudentId,
    setInspectedProfile,
    handleDeleteStudentAccount
  } = state;

  return (
    <div className="space-y-6 text-xs">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form
          onSubmit={handleCreateStudentVerification}
          className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <h2 className="text-base font-bold text-emerald-400">Create Student Verification</h2>
          <p className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded-xl px-3 py-2">
            Student <strong>Username</strong> is their <strong>Full Name</strong>. Duplicate{' '}
            <strong>Name + Surname</strong> is blocked. The system creates a{' '}
            <strong>temporary password</strong>, shown in the student&apos;s Profile until the
            student changes it at the first sign-in.
          </p>

          <div>
            <label className="text-slate-300 font-bold block mb-1">
              Student Full Name (Username)
            </label>
            <input
              type="text"
              required
              value={newStudentName}
              onChange={(e) => setNewStudentName(e.target.value)}
              placeholder="e.g. Juan Dela Cruz"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold"
            />
          </div>

          <div>
            <label className="text-slate-300 font-bold block mb-1">
              Student Email (Optional)
            </label>
            <input
              type="email"
              value={newStudentEmail}
              onChange={(e) => setNewStudentEmail(e.target.value)}
              placeholder="Optional (student can add their own)"
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
            />
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold transition cursor-pointer"
          >
            {loading ? 'Creating...' : 'Create Student Verification'}
          </button>
        </form>

        <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-white">
                View Enrolled Students ({filteredEnrolledStudents.length})
              </h2>
              <StudentRequestCountBadge count={pendingStudentRequestCount} />
            </div>
            <span className="text-[11px] text-slate-400">Click student to inspect or delete</span>
          </div>

          <div className="relative">
            <Search size={15} className="absolute left-3.5 top-3 text-slate-400" />
            <input
              type="text"
              value={enrolledStudentSearch}
              onChange={(e) => setEnrolledStudentSearch(e.target.value)}
              placeholder="Search student name"
              className="w-full pl-9 pr-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
            />
          </div>

          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
            {filteredEnrolledStudents.length === 0 ? (
              <p className="text-slate-500 italic py-6 text-center">No enrolled students found.</p>
            ) : (
              filteredEnrolledStudents.map((st) => {
                const verified = Boolean(st.isVerified);
                const stImg = verifiedStudentPhoto(st);
                const stName = st.name || st.username || 'Student';
                const isSelected = String(st.id) === String(selectedStudentId);
                const recoveryRequest = findRequestForStudent(st, studentRecoveryRequests);

                return (
                  <div
                    key={st.id}
                    onClick={() =>
                      setSelectedStudentId((prev) =>
                        String(prev) === String(st.id) ? '' : String(st.id)
                      )
                    }
                    className={`p-3 rounded-xl border transition cursor-pointer flex items-center justify-between gap-3 ${
                      isSelected
                        ? 'bg-emerald-600/20 border-emerald-400'
                        : 'bg-[#131b2e] border-slate-700/60 hover:border-slate-500'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {stImg ? (
                        <img
                          src={stImg}
                          alt={stName}
                          className="w-11 h-11 rounded-full object-cover border-2 border-emerald-400 shrink-0"
                        />
                      ) : (
                        <div className="w-11 h-11 rounded-full bg-emerald-600/30 flex items-center justify-center font-bold text-emerald-300 shrink-0">
                          {stName.charAt(0).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-bold text-white truncate">{stName}</p>
                          <StudentNameExclamationBadge
                            hasRequest={recoveryRequest?.status === 'pending'}
                            label="Student requested password reset or 6-digit OTP"
                          />
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              verified
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                            }`}
                          >
                            {verified ? 'Fully Verified' : 'Pending Verification'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-400 font-mono truncate">
                          ID: {st.id} • Password: {st.passwordStatus}
                          {st.section ? ` • Section: ${st.section.name}` : ' • No section yet'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setInspectedProfile({ kind: 'student', data: st });
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[10px] font-bold cursor-pointer"
                      >
                        Profile
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteStudentAccount(st);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[10px] font-bold cursor-pointer transition"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

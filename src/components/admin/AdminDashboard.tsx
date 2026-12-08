import { StudentRequestCountBadge } from '../StudentRecoveryBadge';
import { AdminDashboardProps } from './shared';
import { useAdminDashboard } from './useAdminDashboard';
import TeachersStep from './TeachersStep';
import SubjectsStep from './SubjectsStep';
import StudentsStep from './StudentsStep';
import AssignStep from './AssignStep';
import ProfileModal from './ProfileModal';

export default function AdminDashboard(props: AdminDashboardProps) {
  const state = useAdminDashboard(props);
  const {
    triggerLogout,
    setFlowStep,
    flowStep,
    teachers,
    subjects,
    sections,
    pendingStudentRequestCount,
    students,
    loadError,
    error,
    successMsg
  } = state;

  return (
    <div className="min-h-screen bg-[#070b14] text-white p-4 md:p-6 space-y-6 select-none">
      <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-lg md:text-xl font-black tracking-wide uppercase text-white">
            ADMIN CONTROL CENTER
          </h1>
          <p className="text-xs text-slate-400">
            Teacher Portals, Subjects, Student Verifications &amp; Sections
          </p>
        </div>

        <button
          type="button"
          onClick={triggerLogout}
          className="px-4 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-bold transition cursor-pointer"
        >
          Sign Out
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() => setFlowStep(1)}
          className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
            flowStep === 1
              ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg'
              : 'bg-[#0d1322] border-slate-800 text-slate-300 hover:border-slate-700'
          }`}
        >
          <p className="text-[10px] font-black uppercase tracking-wider opacity-80">
            1. TEACHER PORTAL
          </p>
          <p className="text-sm font-bold mt-0.5">Create Teacher Account Portal</p>
          <p className="text-[11px] opacity-80 mt-1">{teachers.length} Registered Teachers</p>
        </button>

        <button
          type="button"
          onClick={() => setFlowStep(2)}
          className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
            flowStep === 2
              ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg'
              : 'bg-[#0d1322] border-slate-800 text-slate-300 hover:border-slate-700'
          }`}
        >
          <p className="text-[10px] font-black uppercase tracking-wider opacity-80">2. SUBJECTS</p>
          <p className="text-sm font-bold mt-0.5">Create Subject</p>
          <p className="text-[11px] opacity-80 mt-1">{subjects.length} Total Subjects</p>
        </button>

        <button
          type="button"
          onClick={() => setFlowStep(3)}
          className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
            flowStep === 3
              ? 'bg-indigo-600 border-indigo-400 text-white shadow-lg'
              : 'bg-[#0d1322] border-slate-800 text-slate-300 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[10px] font-black uppercase tracking-wider opacity-80">
              3. STUDENT VERIFICATION
            </p>
            <StudentRequestCountBadge count={pendingStudentRequestCount} />
          </div>
          <p className="text-sm font-bold mt-0.5">Create Student Verification</p>
          <p className="text-[11px] opacity-80 mt-1">{students.length} Enrolled Students</p>
        </button>

        <button
          type="button"
          onClick={() => setFlowStep(4)}
          className={`text-left p-4 rounded-2xl border transition cursor-pointer ${
            flowStep === 4
              ? 'bg-emerald-600 border-emerald-400 text-white shadow-lg'
              : 'bg-[#0d1322] border-slate-800 text-slate-300 hover:border-slate-700'
          }`}
        >
          <p className="text-[10px] font-black uppercase tracking-wider opacity-80">
            4. SECTIONS
          </p>
          <p className="text-sm font-bold mt-0.5">Put Students in Sections</p>
          <p className="text-[11px] opacity-80 mt-1">{sections.length} Sections</p>
        </button>
      </div>

      {loadError && (
        <p className="text-xs text-rose-400 bg-rose-500/10 p-3 rounded-xl border border-rose-500/20 font-bold">
          {loadError}
        </p>
      )}
      {error && (
        <p className="text-xs text-rose-400 bg-rose-500/10 p-3 rounded-xl border border-rose-500/20 font-bold">
          {error}
        </p>
      )}
      {successMsg && (
        <p className="text-xs text-emerald-400 bg-emerald-500/10 p-3 rounded-xl border border-emerald-500/20 font-bold">
          {successMsg}
        </p>
      )}

      {flowStep === 1 && <TeachersStep state={state} />}

      {flowStep === 2 && <SubjectsStep state={state} />}

      {flowStep === 3 && <StudentsStep state={state} />}

      {flowStep === 4 && <AssignStep state={state} />}

      <ProfileModal state={state} />
    </div>
  );
}

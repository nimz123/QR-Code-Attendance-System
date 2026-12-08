import { verifiedStudentPhoto } from './shared';
import { StudentNameExclamationBadge, StudentRecoveryRequestBanner } from '../StudentRecoveryBadge';
import { VerifiedStudentAttendanceCalendar } from './VerifiedStudentAttendanceCalendar';
import { teacherPhoto } from '../photoSync';
import { TeacherClassOnlyCalendar } from './TeacherClassOnlyCalendar';
import type { AdminDashboardState } from './useAdminDashboard';

export default function ProfileModal({ state }: { state: AdminDashboardState }) {
  const {
    inspectedProfile,
    setInspectedProfile,
    error,
    inspectedStudentRequest,
    handleIssueRecoveryCode,
    handleNewTemporaryPassword,
    loading,
    classDays,
    classes,
    subjects,
    teacherName,
    saveChange
  } = state;
  if (!inspectedProfile) return null;

  const { id: inspectedId } = inspectedProfile.data;
  const ownClasses = classes.filter((c) =>
    inspectedProfile.kind === 'teacher'
      ? c.teacherId === inspectedId
      : inspectedProfile.data.classIds.includes(c.id)
  );

  return (
    <div
      onClick={() => setInspectedProfile(null)}
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-[#0d1322] border border-slate-700 rounded-2xl p-5 w-full max-w-md max-h-[90vh] overflow-y-auto space-y-4 text-xs shadow-2xl"
      >
        {error && <p className="text-rose-400 font-bold">{error}</p>}
        {inspectedProfile.kind === 'student' && (
          <>
                <div className="flex items-center gap-3">
                  {verifiedStudentPhoto(inspectedProfile.data) ? (
                    <img
                      src={verifiedStudentPhoto(inspectedProfile.data)}
                      alt={inspectedProfile.data.name || 'Student'}
                      className="w-16 h-16 rounded-full object-cover border-2 border-emerald-500"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-full bg-emerald-600/30 border-2 border-emerald-500 flex items-center justify-center text-lg font-black text-emerald-300">
                      {(inspectedProfile.data.name || inspectedProfile.data.username || 'S')
                        .charAt(0)
                        .toUpperCase()}
                    </div>
                  )}
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-black text-white">
                        {inspectedProfile.data.name ||
                          inspectedProfile.data.username ||
                          'Student'}
                      </h3>
                      <StudentNameExclamationBadge
                        hasRequest={inspectedStudentRequest?.status === 'pending'}
                        label="Student requested password reset or 6-digit OTP"
                      />
                    </div>
                    <p className="text-slate-400 font-mono">
                      Username: {inspectedProfile.data.username || inspectedProfile.data.name}
                    </p>
                    <p className="text-slate-400 font-mono">
                      ID: {inspectedProfile.data.id}
                    </p>
                    {inspectedProfile.data.passwordStatus === 'Temporary' ? (
                      <p className="text-slate-400 font-mono">
                        Temporary password:{' '}
                        <strong className="text-emerald-300 select-all">
                          {inspectedProfile.data.temporaryPassword || 'not saved'}
                        </strong>{' '}
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => handleNewTemporaryPassword(inspectedProfile.data)}
                          className="font-sans font-bold text-indigo-300 hover:underline cursor-pointer disabled:opacity-50"
                        >
                          Create new
                        </button>
                      </p>
                    ) : (
                      <p className="text-slate-400 font-mono">Password: Set by the student</p>
                    )}
                    <p className="text-amber-300 font-bold mt-0.5">
                      Status:{' '}
                      {inspectedProfile.data.isVerified
                        ? 'Fully Verified'
                        : 'Pending Verification'}
                    </p>
                  </div>
                </div>

            {inspectedStudentRequest && (
              <StudentRecoveryRequestBanner
                request={inspectedStudentRequest}
                onGenerateOtp={handleIssueRecoveryCode}
              />
            )}

            <div className="bg-[#131b2e] border border-slate-800 rounded-xl p-3 text-slate-300 space-y-1">
              <p>
                Section:{' '}
                <strong className="text-indigo-300">
                  {inspectedProfile.data.section?.name || 'None yet'}
                </strong>
              </p>
              {ownClasses.map((c) => (
                <p key={c.id}>
                  <strong className="text-amber-300">{c.subject?.name || 'No subject'}</strong>,{' '}
                  {teacherName(c.teacherId)}
                  {c.sectionId !== inspectedProfile.data.sectionId && ` (with ${c.section.name})`}
                </p>
              ))}
            </div>

            <VerifiedStudentAttendanceCalendar
              key={inspectedProfile.data.id}
              student={inspectedProfile.data}
            />
          </>
        )}

        {inspectedProfile.kind === 'teacher' && (
          <>
            <div className="flex items-center gap-3">
              {teacherPhoto(inspectedProfile.data) ? (
                <img
                  src={teacherPhoto(inspectedProfile.data)}
                  alt={inspectedProfile.data.name || 'Teacher'}
                  className="w-16 h-16 rounded-full object-cover border-2 border-indigo-500"
                />
              ) : (
                <div className="w-16 h-16 rounded-full bg-indigo-600/30 border-2 border-indigo-500 flex items-center justify-center text-lg font-black text-indigo-300">
                  {(inspectedProfile.data.name || 'T').charAt(0).toUpperCase()}
                </div>
              )}
              <div>
                <h3 className="text-sm font-black text-white">
                  {inspectedProfile.data.name || inspectedProfile.data.username || 'Teacher'}
                </h3>
                <p className="text-slate-400">{inspectedProfile.data.email || ''}</p>
              </div>
            </div>
            <div className="bg-[#131b2e] border border-slate-800 rounded-xl p-3 space-y-1.5 text-slate-300">
              <p>
                Subjects:{' '}
                <strong className="text-indigo-300">
                  {subjects
                    .filter((s) => s.teacherIds.includes(inspectedId))
                    .map((s) => s.name)
                    .join(', ') || 'None'}
                </strong>
              </p>
              <p>
                Classes:{' '}
                <strong className="text-emerald-300">
                  {ownClasses
                    .map((c) => `${c.section.name} - ${c.subject?.name || 'No subject'}`)
                    .join(', ') || 'None'}
                </strong>
              </p>
            </div>

            <TeacherClassOnlyCalendar
              records={classDays.filter((d) => d.teacherId === inspectedProfile.data.id)}
              onSetDay={(date, status) =>
                saveChange(
                  `/api/admin/teachers/${encodeURIComponent(inspectedProfile.data.id)}/class-days`,
                  'PUT',
                  { date, status }
                )
              }
            />
          </>
        )}

        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => setInspectedProfile(null)}
            className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

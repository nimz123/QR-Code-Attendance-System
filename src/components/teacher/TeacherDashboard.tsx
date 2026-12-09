import { AlertTriangle, ClipboardList } from "lucide-react";
import { TeacherDashboardProps, initialOf } from "./shared";
import { useTeacherDashboard } from "./useTeacherDashboard";
import SectionsTab from "./SectionsTab";
import PendingStudentsTab from "./PendingStudentsTab";
import MasterlistTab from "./MasterlistTab";
import StudentLogsTab from "./StudentLogsTab";
import ScheduleLogsTab from "./ScheduleLogsTab";
import ApprovalsTab from "./ApprovalsTab";
import TabletTab from "./TabletTab";
import RecordsTab from "./RecordsTab";
import ProfileModal from "./ProfileModal";
import { formatTime } from '../../lib/dates';

export default function TeacherDashboard(props: TeacherDashboardProps) {
  const state = useTeacherDashboard(props);
  const {
    latePopupAlert,
    setLatePopupAlert,
    setActiveTab,
    activeTab,
    classes,
    pendingStudents,
    classStudents,
    studentLogs,
    pendingApprovalRecords,
    triggerLogout,
    setSelectedProfile,
    teacher,
    subjectNames,
    setIsEditingPhoto,
    isEditingPhoto,
    handleTeacherPhotoUpload,
    error,
    loadError,
    successMsg
  } = state;

  return (
    <div className="min-h-screen bg-[#070b14] text-white flex flex-col md:flex-row select-none">
      {latePopupAlert && (
        <div className="fixed top-5 right-5 z-50 max-w-sm w-full bg-[#0d1322] border-2 border-amber-500 rounded-2xl p-4 shadow-2xl space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-400 font-black text-xs uppercase tracking-wide">
              <AlertTriangle size={18} />
              <span>Student Marked Late!</span>
            </div>
            <button
              type="button"
              onClick={() => setLatePopupAlert(null)}
              className="text-slate-400 hover:text-white text-xs font-bold cursor-pointer"
            >
              Close
            </button>
          </div>
          <p className="text-xs text-white font-bold">
            {latePopupAlert.student?.name || "Student"} (ID: {latePopupAlert.studentCode})
          </p>
          <p className="text-[11px] text-slate-300">
            Section: <strong>{latePopupAlert.sectionName}</strong> • Subject:{" "}
            {latePopupAlert.subjectName}
          </p>
          <p className="text-[11px] text-amber-300 font-semibold">
            {latePopupAlert.date} • {formatTime(latePopupAlert.time)} — Status: LATE
          </p>
        </div>
      )}

      <div className="w-full md:w-64 bg-[#0d1322] border-r border-slate-800 p-4 flex flex-col justify-between">
        <div className="space-y-6">
          <div>
            <h1 className="text-base font-black text-indigo-400">Edulectrical</h1>
            <p className="text-[10px] text-slate-400">Teacher Portal</p>
          </div>

          <nav className="space-y-1 text-xs">
            <button
              type="button"
              onClick={() => setActiveTab("sections")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex items-center justify-between ${
                activeTab === "sections"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span>My Classes</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20">
                {classes.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("adminStudents")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex items-center justify-between ${
                activeTab === "adminStudents"
                  ? "bg-emerald-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span>Pending Students</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/20">
                {pendingStudents.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("masterlist")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex items-center justify-between ${
                activeTab === "masterlist"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-1.5">
                <ClipboardList size={14} />
                <span>Class Masterlist</span>
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20">
                {classStudents.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("studentLogs")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex items-center justify-between ${
                activeTab === "studentLogs"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span>Student Logs</span>
              <span className="text-[10px] px-2 py-0.5 rounded bg-indigo-500/20">
                {studentLogs.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("logs")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer ${
                activeTab === "logs"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              Schedule Logs
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("approvals")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer flex justify-between items-center ${
                activeTab === "approvals"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              <span>Approvals</span>
              {pendingApprovalRecords.length > 0 && (
                <span className="bg-amber-500 text-black font-black px-1.5 py-0.5 rounded-full text-[10px]">
                  {pendingApprovalRecords.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("tablet")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer ${
                activeTab === "tablet"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              Tablet Setup
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("records")}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl font-bold transition cursor-pointer ${
                activeTab === "records"
                  ? "bg-indigo-600 text-white"
                  : "text-slate-400 hover:bg-slate-800 hover:text-white"
              }`}
            >
              Attendance Records
            </button>
          </nav>
        </div>

        <button
          type="button"
          onClick={triggerLogout}
          className="mt-6 w-full py-2.5 rounded-xl bg-rose-500/10 text-rose-400 border border-rose-500/20 hover:bg-rose-500/20 text-xs font-bold transition cursor-pointer"
        >
          Sign Out
        </button>
      </div>

      <div className="flex-1 p-4 md:p-6 space-y-6 overflow-y-auto">
        <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 flex flex-col md:flex-row items-center justify-between gap-4 shadow-lg">
          <div
            onClick={() => setSelectedProfile({ kind: "teacher" })}
            className="text-center md:text-left cursor-pointer group space-y-1"
          >
            <h1 className="text-xl md:text-2xl font-black text-white tracking-wide uppercase group-hover:text-indigo-300 transition">
              Welcome, Teacher{" "}
              <span className="text-indigo-400">{teacher.name}</span>
            </h1>
            <p className="text-xs text-slate-400">
              Email: <strong className="text-slate-200">{teacher.email}</strong>
              {subjectNames.length > 0 && (
                <span className="text-indigo-300 font-bold">
                  {" "}
                  - Subjects: {subjectNames.join(", ")}
                </span>
              )}
            </p>
          </div>

          <div className="flex items-center gap-3 bg-[#131b2e] border border-slate-800 p-3 rounded-xl shadow-inner">
            <div
              onClick={() => setSelectedProfile({ kind: "teacher" })}
              className="relative cursor-pointer"
            >
              {teacher.photoUrl ? (
                <img
                  src={teacher.photoUrl}
                  alt={teacher.name || "Teacher Profile"}
                  className="w-14 h-14 rounded-full object-cover border-2 border-indigo-500 shadow-md"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-indigo-600/30 border-2 border-indigo-500 flex items-center justify-center text-lg font-bold text-indigo-300 shadow-md">
                  {initialOf(teacher.name)}
                </div>
              )}
              <span className="absolute bottom-0 right-0 w-3.5 h-3.5 bg-emerald-500 border-2 border-[#131b2e] rounded-full" />
            </div>
            <div>
              <button
                type="button"
                onClick={() => setSelectedProfile({ kind: "teacher" })}
                className="text-xs font-bold text-white hover:text-indigo-300 transition cursor-pointer text-left block"
              >
                {teacher.name}
              </button>
              <button
                type="button"
                onClick={() => setIsEditingPhoto(!isEditingPhoto)}
                className="text-[10px] text-indigo-400 hover:text-indigo-300 font-semibold underline mt-0.5 block transition cursor-pointer"
              >
                {isEditingPhoto ? "Cancel" : "Change Picture"}
              </button>
            </div>
          </div>
        </div>

        {isEditingPhoto && (
          <div className="bg-[#0d1322] border border-indigo-500/30 rounded-2xl p-4 max-w-md shadow-lg space-y-3">
            <h3 className="text-xs font-bold text-indigo-300 uppercase">
              Upload Profile Picture (Synced to Admin)
            </h3>
            <input
              type="file"
              accept="image/*"
              onChange={handleTeacherPhotoUpload}
              className="w-full text-xs text-slate-400 file:mr-4 file:py-2 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-indigo-600 file:text-white hover:file:bg-indigo-500 cursor-pointer"
            />
          </div>
        )}

        {(error || loadError) && (
          <p className="text-xs text-rose-400 bg-rose-500/10 p-3 rounded-xl border border-rose-500/20 font-bold">
            {error || loadError}
          </p>
        )}
        {successMsg && (
          <p className="text-xs text-emerald-400 bg-emerald-500/10 p-3 rounded-xl border border-emerald-500/20 font-bold">
            {successMsg}
          </p>
        )}

        {activeTab === "sections" && <SectionsTab state={state} />}

        {activeTab === "adminStudents" && <PendingStudentsTab state={state} />}

        {activeTab === "masterlist" && <MasterlistTab state={state} />}

        {activeTab === "studentLogs" && <StudentLogsTab state={state} />}

        {activeTab === "logs" && <ScheduleLogsTab state={state} />}

        {activeTab === "approvals" && <ApprovalsTab state={state} />}

        {activeTab === "tablet" && <TabletTab />}

        {activeTab === "records" && <RecordsTab state={state} />}
      </div>

      <ProfileModal state={state} />
    </div>
  );
}

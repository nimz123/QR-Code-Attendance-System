import { Search, UserCheck } from 'lucide-react';
import { ClassEntry } from './shared';
import type { AdminDashboardState } from './useAdminDashboard';
import { formatTime } from '../../lib/dates';

export default function AssignStep({ state }: { state: AdminDashboardState }) {
  const {
    students,
    sections,
    classes,
    filteredAssignStudents,
    assignStudentSearch,
    setAssignStudentSearch,
    selectedStudentId,
    selectStudent,
    selectedStudentObj,
    selectedSectionId,
    setSelectedSectionId,
    setInspectedProfile,
    handleAssignSection,
    handleDeleteClass,
    handleDeleteSection,
    teacherName,
    loading
  } = state;

  const classesOf = (sectionId: string) => classes.filter((c) => c.sectionId === sectionId);
  const describe = (cls: ClassEntry) =>
    `${cls.subject?.name || 'No subject'}, ${teacherName(cls.teacherId)}${
      cls.startTime ? `, ${formatTime(cls.startTime)} - ${formatTime(cls.endTime)}` : ''
    }`;

  return (
    <div className="space-y-6 text-xs">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-3">
          <h2 className="text-base font-bold text-emerald-400">
            Select Student ({filteredAssignStudents.length})
          </h2>
          <div className="relative">
            <Search size={14} className="absolute left-3.5 top-3 text-slate-400" />
            <input
              type="text"
              value={assignStudentSearch}
              onChange={(e) => setAssignStudentSearch(e.target.value)}
              placeholder="Search name, student ID or section..."
              className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
            />
          </div>
          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {filteredAssignStudents.map((st) => {
              const isSelected = st.id === selectedStudentId;
              return (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => selectStudent(st)}
                  className={`w-full text-left p-3 rounded-xl border transition cursor-pointer flex items-center justify-between gap-2 ${
                    isSelected
                      ? 'bg-emerald-600/20 border-emerald-400'
                      : 'bg-[#131b2e] border-slate-700/60 hover:border-slate-500'
                  }`}
                >
                  <span className="min-w-0">
                    <span className="font-bold text-white truncate block">
                      {st.name} ({st.id})
                    </span>
                    <span
                      className={`text-[11px] ${st.section ? 'text-slate-400' : 'text-amber-300'}`}
                    >
                      {st.section ? `Section: ${st.section.name}` : 'No section yet'}
                    </span>
                  </span>
                  {isSelected && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                      Selected
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <form
          onSubmit={handleAssignSection}
          className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4"
        >
          <h2 className="text-base font-bold text-indigo-400 flex items-center gap-2">
            <UserCheck size={18} />
            <span>Put the Student in a Section</span>
          </h2>
          <p className="text-slate-400">
            A student has one section and takes all of its subjects. For an irregular student, the
            teacher of the class adds or removes them.
          </p>

          <div className="bg-[#131b2e] border border-slate-700/60 rounded-xl p-3 flex items-center justify-between gap-2">
            <p className="text-sm font-bold text-emerald-300 truncate">
              {selectedStudentObj
                ? `${selectedStudentObj.name} (${selectedStudentObj.id})`
                : 'Click a student on the left'}
            </p>
            {selectedStudentObj && (
              <button
                type="button"
                onClick={() => setInspectedProfile({ kind: 'student', data: selectedStudentObj })}
                className="px-2.5 py-1 rounded-lg bg-indigo-600/25 text-indigo-300 text-[10px] font-bold cursor-pointer shrink-0"
              >
                Profile
              </button>
            )}
          </div>

          <label className="block space-y-1.5">
            <span className="text-indigo-300 font-bold block">Section</span>
            <select
              value={selectedSectionId}
              onChange={(e) => setSelectedSectionId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold cursor-pointer"
            >
              <option value="">No section</option>
              {sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.name}
                </option>
              ))}
            </select>
          </label>

          {selectedSectionId && (
            <div className="bg-[#131b2e] border border-indigo-500/30 rounded-xl p-3 space-y-1">
              <p className="text-slate-400 font-bold">Subjects of this section:</p>
              {classesOf(selectedSectionId).map((cls) => (
                <p key={cls.id} className="text-slate-200">
                  {describe(cls)}
                </p>
              ))}
              {classesOf(selectedSectionId).length === 0 && (
                <p className="text-slate-500 italic">None yet.</p>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={loading || !selectedStudentObj}
            className="w-full py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-bold transition cursor-pointer"
          >
            {loading ? 'Saving...' : 'Save Section'}
          </button>
        </form>
      </div>

      <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-3">
        <h2 className="text-base font-bold text-white">All Sections ({sections.length})</h2>
        <p className="text-slate-400">
          Teachers create sections and add their subject to them. A section can be deleted when it
          has no subjects and no students.
        </p>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {sections.map((section) => {
            const own = classesOf(section.id);
            const count = students.filter((st) => st.sectionId === section.id).length;
            return (
              <div
                key={section.id}
                className="bg-[#131b2e] border border-slate-700/60 rounded-xl p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold text-white">
                    {section.name} <span className="text-slate-400">({count} students)</span>
                  </p>
                  {own.length === 0 && count === 0 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteSection(section)}
                      className="px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-bold cursor-pointer"
                    >
                      Delete Section
                    </button>
                  )}
                </div>
                {own.length === 0 && <p className="text-slate-500 italic">No subjects yet.</p>}
                {own.map((cls) => (
                  <div key={cls.id} className="flex items-center justify-between gap-2">
                    <p className="text-slate-300">{describe(cls)}</p>
                    <button
                      type="button"
                      onClick={() => handleDeleteClass(cls)}
                      className="px-2 py-0.5 rounded-lg bg-rose-500/10 text-rose-300 text-[10px] font-bold cursor-pointer shrink-0"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

import { Plus, X, Search } from 'lucide-react';
import type { AdminDashboardState } from './useAdminDashboard';

export default function SubjectsStep({ state }: { state: AdminDashboardState }) {
  const {
    handleCreateMultipleSubjects,
    handleAddSubjectRow,
    subjects,
    setSubjectMode,
    subjectMode,
    pickedSubjects,
    togglePickedSubject,
    subjectDrafts,
    handleUpdateSubjectRow,
    handleRemoveSubjectRow,
    subjectTeacherSearch,
    setSubjectTeacherSearch,
    newSubjectTeacherId,
    setNewSubjectTeacherId,
    filteredSubjectTeachers,
    loading,
    teachers,
    setInspectedProfile,
    handleDeleteSubject,
    handleRemoveSubjectTeacher
  } = state;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
      <form
        onSubmit={handleCreateMultipleSubjects}
        className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-indigo-400">Create Subjects</h2>
          <button
            type="button"
            onClick={handleAddSubjectRow}
            className="px-3 py-1.5 rounded-xl bg-indigo-600/25 hover:bg-indigo-600/40 text-indigo-300 border border-indigo-500/40 font-bold flex items-center gap-1 cursor-pointer transition"
          >
            <Plus size={14} />
            <span>Add Subject</span>
          </button>
        </div>

        {subjects.length > 0 && (
          <div className="bg-[#131b2e] border border-indigo-500/30 rounded-xl p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-indigo-300">
                A subject can have several teachers. Choose:
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setSubjectMode('existing')}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer transition ${
                    subjectMode === 'existing'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Pick Created Subjects
                </button>
                <button
                  type="button"
                  onClick={() => setSubjectMode('new')}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-bold cursor-pointer transition ${
                    subjectMode === 'new'
                      ? 'bg-indigo-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Create New Subjects
                </button>
              </div>
            </div>

            {subjectMode === 'existing' && (
              <div className="max-h-48 overflow-y-auto rounded-xl bg-[#0b101d] border border-emerald-500/40 p-1.5">
                {subjects.map((sub) => {
                  const taught = sub.teacherIds.includes(newSubjectTeacherId);
                  return (
                    <label
                      key={sub.id}
                      className={`flex items-center gap-2.5 px-2 py-1.5 rounded-lg font-bold text-emerald-200 ${
                        taught ? 'opacity-50' : 'cursor-pointer hover:bg-slate-800'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={taught || pickedSubjects.includes(sub.name)}
                        disabled={taught}
                        onChange={() => togglePickedSubject(sub.name)}
                        className="accent-emerald-500"
                      />
                      <span>
                        {sub.name}
                        {taught && ' (already assigned)'}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {subjectMode === 'new' && (
          <div className="space-y-2.5">
            {subjectDrafts.map((draftVal, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <input
                  type="text"
                  value={draftVal}
                  onChange={(e) => handleUpdateSubjectRow(idx, e.target.value)}
                  placeholder="Math"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-white font-bold"
                />
                {subjectDrafts.length > 1 && (
                  <button
                    type="button"
                    onClick={() => handleRemoveSubjectRow(idx)}
                    title="Remove subject row"
                    className="p-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 cursor-pointer"
                  >
                    <X size={15} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        <div className="space-y-2">
          <label className="text-slate-300 font-bold block">{subjectMode === 'new' ? 'Teacher (optional)' : 'Search & Select a Teacher'}</label>
          <div className="relative">
            <Search size={14} className="absolute left-3.5 top-3 text-slate-400" />
            <input
              type="text"
              value={subjectTeacherSearch}
              onChange={(e) => setSubjectTeacherSearch(e.target.value)}
              placeholder="Search teacher name..."
              className="w-full pl-9 pr-3.5 py-2 rounded-xl bg-[#131b2e] border border-slate-700 text-white"
            />
          </div>

          <select
            value={newSubjectTeacherId}
            onChange={(e) => setNewSubjectTeacherId(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-[#131b2e] border border-slate-700 text-indigo-300 font-bold cursor-pointer"
          >
            <option value="">
              {subjectMode === 'new' ? '-- No teacher yet --' : '-- Select a Teacher --'}
            </option>
            {filteredSubjectTeachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name || t.username || 'Teacher'}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          disabled={loading}
          className="w-full py-3 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold transition cursor-pointer"
        >
          {loading ? 'Saving...' : subjectMode === 'new' ? 'Save Subjects' : 'Assign to Teacher'}
        </button>
      </form>

      <div className="bg-[#0d1322] border border-slate-800 rounded-2xl p-5 space-y-3">
        <h2 className="text-base font-bold text-emerald-400">
          Created Subjects ({subjects.length})
        </h2>
        {subjects.length === 0 ? (
          <p className="text-slate-500 italic py-6 text-center">No subjects created yet.</p>
        ) : (
          <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
            {subjects.map((sub) => {
              const own = teachers.filter((t) => sub.teacherIds.includes(t.id));
              return (
                <div
                  key={sub.id}
                  className="bg-[#131b2e] border border-slate-700/60 rounded-xl p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 space-y-1">
                    <p className="font-bold text-white truncate">{sub.name}</p>
                    {own.length === 0 && <p className="text-[11px] text-amber-300">No teacher yet</p>}
                    {own.map((t) => (
                      <p key={t.id} className="text-[11px] text-indigo-300 flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInspectedProfile({ kind: 'teacher', data: t })}
                          className="hover:underline cursor-pointer"
                        >
                          {t.name}
                        </button>
                        <button
                          type="button"
                          title={`${t.name} no longer teaches ${sub.name}`}
                          aria-label={`Remove ${t.name} from ${sub.name}`}
                          onClick={() => handleRemoveSubjectTeacher(sub, t)}
                          className="text-rose-300 cursor-pointer"
                        >
                          <X size={12} />
                        </button>
                      </p>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteSubject(sub)}
                    className="px-3 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-[11px] font-bold shrink-0 cursor-pointer transition"
                  >
                    Delete
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

import React, { useEffect, useMemo, useState } from 'react';

export interface QrSubjectItem {
  id: string;
  name: string;
  room?: string | null;
  teacherId?: string | null;
}

export interface QrSectionScheduleItem {
  room?: string | null;
}

export interface QrSectionItem {
  id: string;
  name: string;
  room?: string | null;
  subjectId?: string | null;
  teacherId?: string | null;
  schedules?: QrSectionScheduleItem[];
}

export interface TeacherQrPayload {
  system: 'KHLARESKWELA_ATTENDANCE_QR';
  qrSessionId: string;
  teacherId: string;
  teacherName: string;
  subjectId: string;
  subjectName: string;
  sectionId: string;
  sectionName: string;
  room: string;
  mode: 'TIME_IN' | 'TIME_OUT';
  autoFillStudentPortal: boolean;
  issuedAt: string;
}

export interface StudentTimeOutAutoFillData {
  qrSessionId: string;
  teacherId: string;
  teacherName: string;
  subjectId: string;
  subjectName: string;
  sectionId: string;
  sectionName: string;
  room: string;
  mode: 'TIME_OUT';
  timeOutAt: string;
}

interface TeacherQrAttendanceProps {
  teacher: {
    id: string;
    name?: string;
    username?: string;
  };
  subjects: QrSubjectItem[];
  sections: QrSectionItem[];
  onQrGenerated?: (payload: TeacherQrPayload, rawText: string) => void;
}

export function resolveAssignedRoom(
  subject?: QrSubjectItem | null,
  section?: QrSectionItem | null
): string {
  const fromSectionSchedule = section?.schedules?.find((s) => s?.room)?.room;
  return String(
    section?.room || fromSectionSchedule || subject?.room || ''
  ).trim();
}

export function parseTeacherQrPayload(rawValue: string): TeacherQrPayload | null {
  try {
    const parsed = JSON.parse(String(rawValue || '').trim());
    if (
      !parsed ||
      parsed.system !== 'KHLARESKWELA_ATTENDANCE_QR' ||
      !parsed.teacherId ||
      !parsed.sectionId ||
      !['TIME_IN', 'TIME_OUT'].includes(parsed.mode)
    ) {
      return null;
    }

    return {
      system: 'KHLARESKWELA_ATTENDANCE_QR',
      qrSessionId: String(parsed.qrSessionId || ''),
      teacherId: String(parsed.teacherId),
      teacherName: String(parsed.teacherName || 'Teacher'),
      subjectId: String(parsed.subjectId || ''),
      subjectName: String(parsed.subjectName || ''),
      sectionId: String(parsed.sectionId),
      sectionName: String(parsed.sectionName || ''),
      room: String(parsed.room || ''),
      mode: parsed.mode,
      autoFillStudentPortal: parsed.mode === 'TIME_OUT',
      issuedAt: String(parsed.issuedAt || new Date().toISOString())
    };
  } catch {
    return null;
  }
}

export function buildStudentTimeOutAutoFill(
  rawQrValue: string
): StudentTimeOutAutoFillData | null {
  const payload = parseTeacherQrPayload(rawQrValue);
  if (!payload || payload.mode !== 'TIME_OUT') {
    return null;
  }

  return {
    qrSessionId: payload.qrSessionId,
    teacherId: payload.teacherId,
    teacherName: payload.teacherName,
    subjectId: payload.subjectId,
    subjectName: payload.subjectName,
    sectionId: payload.sectionId,
    sectionName: payload.sectionName,
    room: payload.room,
    mode: 'TIME_OUT',
    timeOutAt: new Date().toISOString()
  };
}

export const TeacherQrAttendance: React.FC<TeacherQrAttendanceProps> = ({
  teacher,
  subjects,
  sections,
  onQrGenerated
}) => {
  const teacherId = String(teacher?.id || '').trim();
  const teacherName = String(teacher?.name || teacher?.username || 'Teacher').trim();

  const availableSubjects = useMemo(() => {
    const filtered = subjects.filter((sub) =>
      sub.teacherId ? String(sub.teacherId) === teacherId : true
    );
    return filtered.length > 0 ? filtered : subjects;
  }, [subjects, teacherId]);

  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(
    availableSubjects[0]?.id || ''
  );

  const filteredSections = useMemo(() => {
    const byTeacher = sections.filter((sec) =>
      sec.teacherId ? String(sec.teacherId) === teacherId : true
    );
    const pool = byTeacher.length > 0 ? byTeacher : sections;
    if (!selectedSubjectId) return pool;

    const matchedSubject = pool.filter(
      (sec) => String(sec.subjectId || '') === String(selectedSubjectId)
    );
    return matchedSubject.length > 0 ? matchedSubject : pool;
  }, [sections, teacherId, selectedSubjectId]);

  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    filteredSections[0]?.id || ''
  );
  const [mode, setMode] = useState<'TIME_IN' | 'TIME_OUT'>('TIME_IN');
  const [generatedPayload, setGeneratedPayload] = useState<TeacherQrPayload | null>(null);
  const [rawQrString, setRawQrString] = useState<string>('');

  useEffect(() => {
    if (
      selectedSubjectId &&
      !availableSubjects.some((s) => String(s.id) === String(selectedSubjectId))
    ) {
      setSelectedSubjectId(availableSubjects[0]?.id || '');
    }
  }, [availableSubjects, selectedSubjectId]);

  useEffect(() => {
    if (
      selectedSectionId &&
      !filteredSections.some((s) => String(s.id) === String(selectedSectionId))
    ) {
      setSelectedSectionId(filteredSections[0]?.id || '');
    }
  }, [filteredSections, selectedSectionId]);

  const handleGenerateQr = () => {
    const chosenSubject =
      availableSubjects.find((s) => String(s.id) === String(selectedSubjectId)) || null;
    const chosenSection =
      filteredSections.find((s) => String(s.id) === String(selectedSectionId)) || null;

    if (!chosenSection) return;

    const assignedRoom = resolveAssignedRoom(chosenSubject, chosenSection);
    const uniqueSuffix = `${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .substring(2, 8)}`;

    const payload: TeacherQrPayload = {
      system: 'KHLARESKWELA_ATTENDANCE_QR',
      qrSessionId: `QR-${teacherId}-${uniqueSuffix}`,
      teacherId,
      teacherName,
      subjectId: chosenSubject ? String(chosenSubject.id) : String(chosenSection.subjectId || ''),
      subjectName: chosenSubject ? chosenSubject.name : '',
      sectionId: String(chosenSection.id),
      sectionName: chosenSection.name,
      room: assignedRoom,
      mode,
      autoFillStudentPortal: mode === 'TIME_OUT',
      issuedAt: new Date().toISOString()
    };

    const encoded = JSON.stringify(payload);
    setGeneratedPayload(payload);
    setRawQrString(encoded);
    onQrGenerated?.(payload, encoded);
  };

  return (
    <div className="rounded-xl border border-slate-800 bg-[#0d1424] p-6 text-white space-y-5">
      <div>
        <h3 className="text-lg font-semibold text-white">Generate Attendance QR Code</h3>
        <p className="text-xs text-slate-400">
          Unique per teacher ({teacherName}) • Room is automatically assigned from subject/section
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-slate-300 mb-1.5">
            Select Subject
          </label>
          <select
            value={selectedSubjectId}
            onChange={(e) => setSelectedSubjectId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-[#090f1d] px-3 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
          >
            {availableSubjects.length === 0 && (
              <option value="">No subjects available</option>
            )}
            {availableSubjects.map((subj) => (
              <option key={subj.id} value={subj.id}>
                {subj.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-300 mb-1.5">
            Select Section
          </label>
          <select
            value={selectedSectionId}
            onChange={(e) => setSelectedSectionId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-[#090f1d] px-3 py-2.5 text-sm text-white focus:border-indigo-500 focus:outline-none"
          >
            {filteredSections.length === 0 && (
              <option value="">No sections available</option>
            )}
            {filteredSections.map((sec) => (
              <option key={sec.id} value={sec.id}>
                {sec.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => setMode('TIME_IN')}
          className={`rounded-lg py-2.5 text-sm font-semibold transition ${
            mode === 'TIME_IN'
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
          }`}
        >
          Time IN
        </button>
        <button
          type="button"
          onClick={() => setMode('TIME_OUT')}
          className={`rounded-lg py-2.5 text-sm font-semibold transition ${
            mode === 'TIME_OUT'
              ? 'bg-indigo-600 text-white'
              : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
          }`}
        >
          Time OUT
        </button>
      </div>

      <button
        type="button"
        onClick={handleGenerateQr}
        disabled={!selectedSectionId}
        className="w-full rounded-lg bg-indigo-600 py-3 text-sm font-semibold text-white hover:bg-indigo-500 disabled:opacity-50 transition"
      >
        Generate Secure QR Code
      </button>

      {generatedPayload && (
        <div className="rounded-lg border border-slate-700/80 bg-[#090f1d] p-4 space-y-2 text-xs">
          <div className="flex items-center justify-between text-slate-300">
            <span>Teacher QR ID:</span>
            <span className="font-mono text-indigo-300">{generatedPayload.qrSessionId}</span>
          </div>
          <div className="flex items-center justify-between text-slate-300">
            <span>Mode:</span>
            <span className="font-semibold text-white">
              {generatedPayload.mode === 'TIME_OUT'
                ? 'TIME OUT (Auto-fills Student Portal)'
                : 'TIME IN'}
            </span>
          </div>
          <div className="flex items-center justify-between text-slate-300">
            <span>Subject / Section:</span>
            <span className="text-white">
              {generatedPayload.subjectName || 'Subject'} • {generatedPayload.sectionName}
            </span>
          </div>
          {generatedPayload.room && (
            <div className="flex items-center justify-between text-slate-300">
              <span>Assigned Room:</span>
              <span className="text-emerald-400">{generatedPayload.room}</span>
            </div>
          )}
          <div className="pt-2 border-t border-slate-800 break-all font-mono text-[11px] text-slate-400">
            {rawQrString}
          </div>
        </div>
      )}
    </div>
  );
};

export default TeacherQrAttendance;
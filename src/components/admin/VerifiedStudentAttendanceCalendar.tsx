import { useState, useEffect } from 'react';
import {
  StudentEntry,
  normalizeAttendanceStatus,
  AttendanceMark,
  formatDateKey
} from './shared';
import { apiFetch } from '../../lib/api';
import { Calendar } from 'lucide-react';

type Mark = { date: string; status: AttendanceMark; subject: string };

// With several subjects in a day, the calendar shows the one that needs attention
const WORST_FIRST: AttendanceMark[] = ['absent', 'late', 'present', 'no-class'];

export function VerifiedStudentAttendanceCalendar({ student }: { student: StudentEntry }) {
  const [records, setRecords] = useState<Mark[]>([]);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    let active = true;
    apiFetch(`/api/admin/students/${encodeURIComponent(student.id)}/records`).then(({ ok, data }) => {
      if (!active) return;
      if (ok && data?.success) {
        setRecords(
          data.records.flatMap((r: any) => {
            const status = normalizeAttendanceStatus(r.status);
            return r.type !== 'Out' && status
              ? [{ date: r.date, status, subject: r.subjectName || 'No subject' }]
              : [];
          })
        );
      }
      else setLoadError(data?.error || 'Could not load the attendance records.');
    });
    return () => {
      active = false;
    };
  }, [student.id]);
  const verified = Boolean(student.isVerified);
  const [calendarOpen, setCalendarOpen] = useState<boolean>(() => verified);
  const [viewDate, setViewDate] = useState<Date>(() => new Date());

  if (loadError) return <p className="text-rose-400 font-bold">{loadError}</p>;

  if (!verified && records.length === 0) {
    return (
      <div className="bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 text-[11px] text-amber-300">
        Attendance calendar will open once this student is <strong>Verified</strong> and has
        attendance records.
      </div>
    );
  }

  if (!calendarOpen) {
    return (
      <div className="bg-[#131b2e] border border-slate-700/70 rounded-xl p-3.5 flex items-center justify-between gap-2">
        <div className="text-[11px] text-slate-300">
          Student attendance calendar is ready ({records.length} record(s)).
        </div>
        <button
          type="button"
          onClick={() => setCalendarOpen(true)}
          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] cursor-pointer"
        >
          Open Calendar
        </button>
      </div>
    );
  }

  const marksByDate = new Map<string, Mark[]>();
  let presentCount = 0;
  let lateCount = 0;
  let absentCount = 0;
  let noClassCount = 0;

  for (const r of records) {
    marksByDate.set(r.date, [...(marksByDate.get(r.date) || []), r]);
    if (r.status === 'present') presentCount += 1;
    else if (r.status === 'late') lateCount += 1;
    else if (r.status === 'absent') absentCount += 1;
    else if (r.status === 'no-class') noClassCount += 1;
  }

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleString('en-US', { month: 'long', year: 'numeric' });
  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const calendarCells: Array<{ day: number | null; marks: Mark[] }> = [];
  for (let i = 0; i < firstDayOfWeek; i += 1) {
    calendarCells.push({ day: null, marks: [] });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const key = formatDateKey(year, month, d);
    calendarCells.push({ day: d, marks: marksByDate.get(key) || [] });
  }

  const getCellStyle = (status: AttendanceMark | null) => {
    if (status === 'present') {
      return 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60 font-black';
    }
    if (status === 'late') {
      return 'bg-amber-500/25 text-amber-200 border-amber-400/60 font-black';
    }
    if (status === 'absent') {
      return 'bg-rose-500/25 text-rose-200 border-rose-400/60 font-black';
    }
    if (status === 'no-class') {
      return 'bg-sky-500/25 text-sky-200 border-sky-400/60 font-black';
    }
    return 'bg-[#0d1322] text-slate-500 border-slate-800/80';
  };

  return (
    <div className="bg-[#131b2e] border border-emerald-500/30 rounded-xl p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-emerald-300 font-bold text-xs">
          <Calendar size={14} />
          <span>Student Calendar ({monthLabel})</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setViewDate(new Date(year, month - 1, 1))}
            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold cursor-pointer"
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => setViewDate(new Date(year, month + 1, 1))}
            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[10px] font-bold cursor-pointer"
          >
            Next
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
        <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 py-1.5 px-2">
          <p className="text-[10px] text-emerald-300 font-bold uppercase">Present</p>
          <p className="text-sm font-black text-emerald-200">{presentCount}</p>
        </div>
        <div className="rounded-lg bg-amber-500/15 border border-amber-500/30 py-1.5 px-2">
          <p className="text-[10px] text-amber-300 font-bold uppercase">Late</p>
          <p className="text-sm font-black text-amber-200">{lateCount}</p>
        </div>
        <div className="rounded-lg bg-rose-500/15 border border-rose-500/30 py-1.5 px-2">
          <p className="text-[10px] text-rose-300 font-bold uppercase">Absent</p>
          <p className="text-sm font-black text-rose-200">{absentCount}</p>
        </div>
        <div className="rounded-lg bg-sky-500/15 border border-sky-500/30 py-1.5 px-2">
          <p className="text-[10px] text-sky-300 font-bold uppercase">No Class</p>
          <p className="text-sm font-black text-sky-200">{noClassCount}</p>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[10px]">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dow) => (
          <div key={dow} className="text-slate-400 font-bold py-0.5">
            {dow}
          </div>
        ))}
        {calendarCells.map((cell, idx) => (
          <div
            key={idx}
            title={
              cell.day
                ? `${monthLabel.split(' ')[0]} ${cell.day}: ${
                    cell.marks.map((m) => `${m.subject} ${m.status}`).join(', ') || 'No Record'
                  }`
                : ''
            }
            className={`h-7 rounded border flex items-center justify-center ${
              cell.day ? getCellStyle(
                    WORST_FIRST.find((s) => cell.marks.some((m) => m.status === s)) || null
                  ) : 'border-transparent'
            }`}
          >
            {cell.day || ''}
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-3 text-[10px] text-slate-300 pt-0.5">
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Present
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-amber-500 inline-block" /> Late
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block" /> Absent
        </span>
        <span className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" /> No Class
        </span>
      </div>
    </div>
  );
}

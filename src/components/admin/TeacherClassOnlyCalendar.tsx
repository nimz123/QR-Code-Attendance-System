import { useState } from 'react';
import { TeacherClassDay, formatDateKey } from './shared';
import { Calendar } from 'lucide-react';

export function TeacherClassOnlyCalendar({
  records,
  onSetDay
}: {
  records: TeacherClassDay[];
  onSetDay: (date: string, status: TeacherClassDay['status']) => void;
}) {
  const [viewDate, setViewDate] = useState<Date>(() => new Date());

  const year = viewDate.getFullYear();
  const month = viewDate.getMonth();
  const monthLabel = viewDate.toLocaleString('en-US', { month: 'long', year: 'numeric' });

  const statusByDate = new Map(records.map((r) => [r.date, r.status] as const));
  const presentCount = records.filter((r) => r.status === 'present').length;
  const noClassCount = records.length - presentCount;

  const persistTeacherDayStatus = (day: number, status: TeacherClassDay['status']) =>
    onSetDay(formatDateKey(year, month, day), status);

  const firstDayOfWeek = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  const calendarCells: Array<{ day: number | null; status: 'present' | 'no-class' | null }> = [];
  for (let i = 0; i < firstDayOfWeek; i += 1) {
    calendarCells.push({ day: null, status: null });
  }
  for (let d = 1; d <= daysInMonth; d += 1) {
    const key = formatDateKey(year, month, d);
    calendarCells.push({ day: d, status: statusByDate.get(key) || null });
  }

  const getCellStyle = (status: 'present' | 'no-class' | null) => {
    if (status === 'present') {
      return 'bg-emerald-500/25 text-emerald-200 border-emerald-400/60 font-black';
    }
    if (status === 'no-class') {
      return 'bg-sky-500/25 text-sky-200 border-sky-400/60 font-black';
    }
    return 'bg-[#0d1322] text-slate-500 border-slate-800/80 hover:border-slate-600';
  };

  return (
    <div className="bg-[#131b2e] border border-indigo-500/30 rounded-xl p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-indigo-300 font-bold text-xs">
          <Calendar size={14} />
          <span>Teacher Class Calendar ({monthLabel})</span>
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

      <div className="grid grid-cols-2 gap-2 text-center">
        <div className="rounded-lg bg-emerald-500/15 border border-emerald-500/30 py-1.5 px-2">
          <p className="text-[10px] text-emerald-300 font-bold uppercase">Present (Has Class)</p>
          <p className="text-sm font-black text-emerald-200">{presentCount}</p>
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
          <button
            key={idx}
            type="button"
            disabled={!cell.day}
            onClick={() => {
              if (!cell.day) return;
              const nextStatus: 'present' | 'no-class' =
                cell.status === 'present' ? 'no-class' : 'present';
              persistTeacherDayStatus(cell.day, nextStatus);
            }}
            title={
              cell.day
                ? `${monthLabel.split(' ')[0]} ${cell.day}: ${
                    cell.status === 'no-class'
                      ? 'NO CLASS'
                      : cell.status === 'present'
                      ? 'PRESENT'
                      : 'Click to mark Present / No Class'
                  }`
                : ''
            }
            className={`h-7 rounded border flex items-center justify-center ${
              cell.day
                ? `${getCellStyle(cell.status)} cursor-pointer`
                : 'border-transparent cursor-default'
            }`}
          >
            {cell.day || ''}
          </button>
        ))}
      </div>

      <div className="flex items-center justify-between gap-2 text-[10px] text-slate-300 pt-0.5">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block" /> Present
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2.5 rounded-sm bg-sky-500 inline-block" /> No Class
          </span>
        </div>
        <span className="text-slate-400">Click date to toggle</span>
      </div>
    </div>
  );
}

// Attendance rules used by the server. Times are school time.
import type { PrismaClient } from '@prisma/client';
import { studentsOfClass } from './classes';
import { localDate } from './dates';

export type ClassHours = {
  startTime?: string | null;
  endTime?: string | null;
  absentCutoffTime?: string | null;
};

// Minutes after midnight for "08:00" or "8:00 AM"
export function minutesOfDay(value: string | null | undefined): number | null {
  const match = /^(\d{1,2}):(\d{2})\s*([ap]m)?$/i.exec((value || '').trim());
  if (!match) return null;
  let hours = Number(match[1]);
  if (match[3]) hours = (hours % 12) + (match[3].toLowerCase() === 'pm' ? 12 : 0);
  return hours * 60 + Number(match[2]);
}

// Present up to the cutoff, Late after it. Absent is only for those who never check in.
export function statusForTimeIn(hours: ClassHours, time: string): 'Present' | 'Late' {
  const now = minutesOfDay(time);
  const start = minutesOfDay(hours.startTime);
  const cutoff = minutesOfDay(hours.absentCutoffTime);
  if (now === null || start === null) return 'Present';
  // a cutoff before the start is a mistake, so the start is used instead
  const lastOnTime = cutoff !== null && cutoff >= start ? cutoff : start;
  return now <= lastOnTime ? 'Present' : 'Late';
}

const DAY = 24 * 60;
const OPENS_BEFORE = 30;
const CLOSES_AFTER = 30; // for Time Out only

// When a scheduled class starts and ends, and when its check-in is open. Never past midnight.
export function classTimes(schedule: { date: string } & ClassHours) {
  const at = (minutes: number) => {
    const time = new Date(`${schedule.date}T00:00:00`);
    time.setMinutes(Math.min(Math.max(minutes, 0), DAY));
    return time;
  };
  const start = minutesOfDay(schedule.startTime) ?? 0;
  const end = minutesOfDay(schedule.endTime) ?? DAY;
  // an end before the start is a mistake, so it is ignored
  const lastMinute = end < start ? DAY : end;
  return {
    opensAt: at(start - OPENS_BEFORE),
    startsAt: at(start),
    endsAt: at(lastMinute),
    closesAt: at(lastMinute + CLOSES_AFTER)
  };
}

export function isNoClassNote(note: string | null | undefined): boolean {
  return /\b(no class(es)?|holiday|suspended)\b/i.test(note || '');
}

type TimedClass = ReturnType<typeof classTimes> & { id: string; noClass: boolean };

// The class to show first: one that is running, then one that is about to start, then one that
// has just ended and can still take a Time Out.
export function currentAndNext(classes: TimedClass[], now: Date) {
  const held = classes
    .filter((c) => !c.noClass)
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());
  const open = held.filter((c) => c.opensAt <= now && now < c.closesAt);
  const current =
    open.filter((c) => c.startsAt <= now && now <= c.endsAt).pop() ||
    open.find((c) => c.startsAt > now) ||
    open[open.length - 1];
  const next = held.find((c) => c.startsAt > now && c !== current);
  return { currentClassId: current?.id || null, nextClassId: next?.id || null };
}

// Students with no record once a scheduled class has ended are recorded as Absent.
// Only dates on the class's schedule count as class days.
export async function markAbsences(prisma: PrismaClient, now = new Date()): Promise<number> {
  const pending = await prisma.classSchedule.findMany({
    where: { absencesMarkedAt: null, date: { lte: localDate(now) } }
  });
  let marked = 0;

  for (const schedule of pending) {
    const { classId, date } = schedule;
    const { endsAt } = classTimes(schedule);
    if (!(now > endsAt)) continue;

    marked += await prisma.$transaction(async (tx) => {
      // Claim it first, so two running servers cannot both do it
      const claimed = await tx.classSchedule.updateMany({
        where: { id: schedule.id, absencesMarkedAt: null },
        data: { absencesMarkedAt: now }
      });
      if (!claimed.count) return 0;

      const cls = await tx.class.findUnique({ where: { id: classId } });
      const noClass =
        isNoClassNote(schedule.note) ||
        (cls?.teacherId &&
          (await tx.teacherClassDay.count({
            where: { teacherId: cls.teacherId, date, status: 'no-class' }
          })));
      // A date added after the class is only a note about the past
      if (!cls || noClass || schedule.createdAt > endsAt) return 0;

      const missing = await tx.student.findMany({
        where: {
          ...studentsOfClass(cls),
          createdAt: { lt: endsAt },
          records: { none: { classId, date } }
        },
        select: { id: true }
      });
      const { count } = await tx.attendanceRecord.createMany({
        data: missing.map(({ id }) => ({
          studentId: id,
          classId,
          date,
          time: '', // the student never checked in
          type: 'In',
          status: 'Absent'
        }))
      });
      return count;
    });
  }
  return marked;
}

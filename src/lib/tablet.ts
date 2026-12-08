// What a check-in tablet shows after a teacher's QR code has been scanned on it
import prisma from './prisma';
import { classTimes, currentAndNext, isNoClassNote } from './attendance';
import { isInClass } from './classes';
import { localDate } from './dates';

const UPCOMING_DAYS = 30;

export async function tabletState(teacherId: string, now = new Date()) {
  const today = localDate(now);
  const lastDay = new Date(now);
  lastDay.setDate(lastDay.getDate() + UPCOMING_DAYS);

  const [teacher, rows, classDays] = await Promise.all([
    prisma.teacher.findUniqueOrThrow({
      where: { id: teacherId },
      select: { id: true, name: true, photo: true }
    }),
    prisma.class.findMany({
      where: { teacherId },
      include: {
        section: { select: { id: true, name: true } },
        subject: { select: { id: true, name: true } },
        exceptions: { select: { studentId: true, type: true } },
        schedules: { where: { date: { gte: today, lte: localDate(lastDay) } } }
      },
      orderBy: { createdAt: 'asc' }
    }),
    prisma.teacherClassDay.findMany({ where: { teacherId, status: 'no-class', date: { gte: today } } })
  ]);
  const students = await prisma.student.findMany({
    where: {
      isActive: true,
      OR: [
        { sectionId: { in: rows.map((c) => c.sectionId) } },
        { exceptions: { some: { type: 'ADDED', classId: { in: rows.map((c) => c.id) } } } }
      ]
    },
    select: { id: true, studentCode: true, name: true, sectionId: true },
    orderBy: { name: 'asc' }
  });
  const studentsIn = (cls: (typeof rows)[number]) =>
    students
      .filter((st) => isInClass(st, cls))
      .map(({ id, studentCode, name }) => ({ id, studentCode, name }));

  const daysOff = new Set(classDays.map((d) => d.date));
  const dates = rows
    .flatMap((cls) => cls.schedules.map((schedule) => ({ cls, schedule })))
    .map(({ cls, schedule }) => ({
      cls,
      date: schedule.date,
      times: classTimes(schedule),
      details: {
        room: schedule.room || cls.room || '',
        startTime: schedule.startTime,
        absentCutoffTime: schedule.absentCutoffTime,
        endTime: schedule.endTime,
        note: schedule.note || '',
        noClass: isNoClassNote(schedule.note) || daysOff.has(schedule.date)
      }
    }))
    .sort((a, b) => a.times.startsAt.getTime() - b.times.startsAt.getTime());
  const todays = dates.filter((d) => d.date === today);

  return {
    serverTime: now.toISOString(),
    date: today,
    teacher: { id: teacher.id, name: teacher.name, photo: teacher.photo || '' },
    ...currentAndNext(
      todays.map((d) => ({ id: d.cls.id, noClass: d.details.noClass, ...d.times })),
      now
    ),
    classes: todays.map(({ cls, details, times }) => ({
      id: cls.id,
      subject: cls.subject,
      section: cls.section,
      ...details,
      opensAt: times.opensAt.toISOString(),
      timeInClosesAt: times.endsAt.toISOString(),
      closesAt: times.closesAt.toISOString(),
      students: studentsIn(cls)
    })),
    teacherClasses: rows.map((cls) => ({
      id: cls.id,
      subject: cls.subject,
      section: cls.section,
      room: cls.room || '',
      startTime: cls.startTime || '',
      absentCutoffTime: cls.absentCutoffTime || '',
      endTime: cls.endTime || '',
      studentCount: studentsIn(cls).length
    })),
    upcoming: dates
      .filter((d) => d.date !== today)
      .map(({ cls, date, details }) => ({ classId: cls.id, date, ...details }))
  };
}

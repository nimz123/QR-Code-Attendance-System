// Demo data for trying the web and mobile apps: npm run db:seed
// Safe to run again: it resets its own demo rows (ids start with "demo_") and touches nothing else.
// Remove everything it made with: npm run db:seed -- --remove
import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';
import { localDate } from '../src/lib/dates';

process.env.TZ ||= 'Asia/Manila';

const prisma = new PrismaClient();
// The default is public knowledge, so anything other than a local database needs its own
const isLocal = /@(localhost|127\.0\.0\.1|db)[:/]/.test(process.env.DATABASE_URL || '');
const password = process.env.DEMO_PASSWORD || (isLocal ? 'demo1234' : '');

const day = (offset: number) => localDate(new Date(Date.now() + offset * 24 * 60 * 60 * 1000));

const minutes = (offset: number) => {
  const time = new Date(Date.now() + offset * 60 * 1000);
  // a class never goes past midnight
  return localDate(time) === day(0) ? time.toTimeString().slice(0, 5) : '23:59';
};

// Open all day, so check-in can be tried at any time
const ALL_DAY_LATE = { startTime: '00:00', absentCutoffTime: '23:59', endTime: '23:59' };
const ALL_DAY_ABSENT = { startTime: '00:00', absentCutoffTime: '00:01', endTime: '23:59' };
const SOON = { startTime: minutes(25), absentCutoffTime: minutes(40), endTime: minutes(85) };

const EARTH = 'demo_sec_earth';
const MARS = 'demo_sec_mars';
const WIRING = 'demo_sub_wiring';
const ELECTRONICS = 'demo_sub_electronics';
const CIRCUITS = 'demo_sub_circuits';
const ONE = 'demo_teacher_1';
const TWO = 'demo_teacher_2';

// One section has several subjects, each with its own teacher
const classes = [
  {
    data: { id: 'demo_cls_earth_wiring', sectionId: EARTH, subjectId: WIRING, teacherId: ONE, room: 'Room 101', ...ALL_DAY_LATE },
    result: 'Late'
  },
  {
    data: { id: 'demo_cls_earth_electronics', sectionId: EARTH, subjectId: ELECTRONICS, teacherId: ONE, room: 'Room 103', ...SOON },
    result: `On time until ${SOON.startTime} today, then Late`
  },
  {
    data: {
      id: 'demo_cls_mars_wiring',
      sectionId: MARS,
      subjectId: WIRING,
      teacherId: ONE,
      room: 'Room 102',
      requireTeacherApproval: true,
      ...ALL_DAY_LATE
    },
    result: 'Waiting for approval'
  },
  {
    data: { id: 'demo_cls_earth_circuits', sectionId: EARTH, subjectId: CIRCUITS, teacherId: TWO, room: 'Lab 1', ...ALL_DAY_LATE },
    result: 'Late'
  },
  {
    data: { id: 'demo_cls_mars_circuits', sectionId: MARS, subjectId: CIRCUITS, teacherId: TWO, room: 'Lab 1', ...ALL_DAY_ABSENT },
    result: 'Absent (after the cutoff)'
  }
];

const students = [
  { code: '900001', name: 'Ana Demo', sectionId: EARTH },
  { code: '900002', name: 'Ben Demo', sectionId: EARTH },
  { code: '900003', name: 'Carla Demo', sectionId: EARTH },
  { code: '900004', name: 'Dino Demo', sectionId: MARS, note: 'irregular: takes Wiring with Demo Earth' },
  { code: '900005', name: 'Ella Demo', sectionId: MARS },
  {
    code: '900006',
    name: 'Nico Demo',
    sectionId: EARTH,
    mustChangePassword: true,
    note: 'must set a new password first'
  }
];

async function remove() {
  const demo = { id: { startsWith: 'demo_' } };
  await prisma.student.deleteMany({ where: demo }); // records and notes go with them
  await prisma.class.deleteMany({
    where: { OR: [demo, { section: demo }] } // also classes added to a demo section by hand
  });
  await prisma.section.deleteMany({ where: demo });
  await prisma.subject.deleteMany({ where: demo });
  await prisma.teacher.deleteMany({ where: demo });
}

async function main() {
  if (process.argv.includes('--remove')) {
    await remove();
    console.log('Demo data removed.');
    return;
  }
  if (password.length < 6) {
    throw new Error('Set DEMO_PASSWORD (6 characters or more) when the database is not local.');
  }

  await remove();
  const passwordHash = await bcrypt.hash(password, 10);
  await prisma.teacher.createMany({
    data: [
      {
        id: 'demo_teacher_1',
        username: 'demo.teacher1',
        name: 'Demo Teacher One',
        email: 'demo.teacher1@example.com',
        passwordHash
      },
      {
        id: 'demo_teacher_2',
        username: 'demo.teacher2',
        name: 'Demo Teacher Two',
        email: 'demo.teacher2@example.com',
        passwordHash
      }
    ]
  });
  const teachers = (...ids: string[]) => ({ connect: ids.map((id) => ({ id })) });
  await prisma.subject.create({
    data: { id: WIRING, name: 'Demo Electrical Wiring', teachers: teachers(ONE, TWO) }
  });
  await prisma.subject.create({
    data: { id: ELECTRONICS, name: 'Demo Electronics', teachers: teachers(ONE) }
  });
  await prisma.subject.create({
    data: { id: CIRCUITS, name: 'Demo Circuits', teachers: teachers(TWO) }
  });
  await prisma.section.createMany({
    data: [
      { id: EARTH, name: 'Demo Earth' },
      { id: MARS, name: 'Demo Mars' }
    ]
  });
  await prisma.class.createMany({ data: classes.map((c) => c.data) });

  // Today and the week after it, so the tablet has something to show every day
  const notes: Record<number, string> = { 2: 'Exam', 3: 'No Class' };
  await prisma.classSchedule.createMany({
    data: classes.flatMap(({ data: { id, room, startTime, absentCutoffTime, endTime } }) =>
      [0, 1, 2, 3, 4, 5, 6, 7].map((offset) => ({
        classId: id,
        date: day(offset),
        room,
        startTime,
        absentCutoffTime,
        endTime,
        note: notes[offset] || ''
      }))
    )
  });

  await prisma.student.createMany({
    data: students.map(({ code, name, sectionId, mustChangePassword = false }) => ({
      id: `demo_stu_${code}`,
      studentCode: code,
      name,
      username: name,
      passwordHash,
      mustChangePassword,
      sectionId
    }))
  });
  await prisma.classException.createMany({
    data: [
      { classId: 'demo_cls_earth_wiring', studentId: 'demo_stu_900004', type: 'ADDED' },
      { classId: 'demo_cls_mars_wiring', studentId: 'demo_stu_900004', type: 'DROPPED' }
    ]
  });

  // Three past days of history, nothing today
  const history = [
    { date: day(-3), time: '07:55', type: 'In', status: 'Present' },
    { date: day(-3), time: '17:02', type: 'Out', status: 'Present' },
    { date: day(-2), time: '08:12', type: 'In', status: 'Late' },
    { date: day(-2), time: '17:00', type: 'Out', status: 'Present' },
    { date: day(-1), time: '', type: 'In', status: 'Absent' }
  ];
  for (const { code, sectionId, mustChangePassword } of students) {
    if (mustChangePassword) continue;
    const classIds =
      code === '900004'
        ? ['demo_cls_earth_wiring', 'demo_cls_mars_circuits']
        : classes.filter((c) => c.data.sectionId === sectionId).map((c) => c.data.id);
    await prisma.attendanceRecord.createMany({
      data: classIds.flatMap((classId, i) =>
        // the second subject has a shorter history, so the subjects can be told apart
        history.slice(i ? 2 : 0).map((h) => ({
          ...h,
          studentId: `demo_stu_${code}`,
          classId,
          createdAt: new Date(`${h.date}T${h.time || '17:05'}:00`)
        }))
      )
    });
  }
  await prisma.studentNote.create({
    data: {
      teacherId: ONE,
      studentId: 'demo_stu_900001',
      date: day(0),
      tag: 'Exam',
      message: 'Bring your tools tomorrow.'
    }
  });

  console.log('Demo data is ready.');
  console.log(`Password for every demo account: ${process.env.DEMO_PASSWORD ? '(DEMO_PASSWORD)' : password}`);
  console.log('Teachers: demo.teacher1, demo.teacher2');
  const sectionName = (id: string) => (id === EARTH ? 'Demo Earth' : 'Demo Mars');
  console.table(
    classes.map(({ data, result }) => ({
      Class: `${sectionName(data.sectionId)}, ${data.subjectId.replace('demo_sub_', '')}`,
      Teacher: data.teacherId === ONE ? 'demo.teacher1' : 'demo.teacher2',
      'Time In now gives': result
    }))
  );
  console.table(
    students.map((s) => ({
      'Student ID': s.code,
      Name: s.name,
      Section: sectionName(s.sectionId),
      Note: s.note || ''
    }))
  );
}

main()
  .catch((err) => {
    console.error(err.message || err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

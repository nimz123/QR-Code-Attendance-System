// Runs the real server against its own database, which is created before the tests and dropped
// after them. Needs PostgreSQL only: npm run services:up, then npm test.
import 'dotenv/config';
import assert from 'node:assert/strict';
import { execSync, spawn, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import jsQR from 'jsqr';
import jwt from 'jsonwebtoken';
import { PrismaClient } from '@prisma/client';
import sharp from 'sharp';
import { classTimes, currentAndNext, markAbsences, statusForTimeIn } from '../src/lib/attendance';
import { localDate } from '../src/lib/dates';

process.env.TZ = 'Asia/Manila';

const TEST_DB = 'attendance_test';
const url = new URL(process.env.DATABASE_URL || 'postgresql://attendance:attendance@localhost:5432/attendance');
// Never create or drop databases on a hosted server
assert.ok(['localhost', '127.0.0.1'].includes(url.hostname), 'Tests only run on a local database.');
const admin = new PrismaClient({ datasourceUrl: url.href });
url.pathname = `/${TEST_DB}`;
const prisma = new PrismaClient({ datasourceUrl: url.href });

const PORT = 5077;
const PASSWORD = 'secret-1';
const PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
const env = {
  ...process.env,
  DATABASE_URL: url.href,
  PORT: String(PORT),
  JWT_SECRET: 'test-secret',
  ADMIN_USERNAME: 'admin',
  ADMIN_PASSWORD: 'admin-secret',
  S3_ENDPOINT: ''
};
let server: ChildProcess;

async function api(method: string, path: string, body?: unknown, token?: string) {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: res.status, data: (await res.json()) as any };
}

async function startServer() {
  server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], { env, stdio: 'inherit' });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await api('GET', '/api/health')).status === 200) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('The server did not start.');
}

async function stopServer() {
  if (!server || server.exitCode !== null) return;
  const exited = new Promise((resolve) => server.once('exit', resolve));
  server.kill();
  await exited;
}

const soon = new Date(Date.now() + 20 * 60 * 1000);
const startTime = localDate(soon) === localDate() ? soon.toTimeString().slice(0, 5) : '23:59';
// Open now at any time of the day
const ON_TIME = { startTime, absentCutoffTime: '23:59', endTime: '23:59' };
const LATE = { startTime: '00:00', absentCutoffTime: '00:00', endTime: '23:59' };
const ENDED = { startTime: '00:00', absentCutoffTime: '00:00', endTime: '00:00' };

let counter = 0;
const addSection = () => prisma.section.create({ data: { name: `Section ${++counter}` } });

// A class with a date today; a new section unless one is given
async function addClass(data: any = {}) {
  const { date = localDate(), note, ...rest } = data;
  const sectionId = rest.sectionId || (await addSection()).id;
  const hours = { ...ON_TIME, ...rest };
  const cls = await prisma.class.create({
    data: { sectionId, subjectId: 'subject', teacherId: 'teacher', ...hours }
  });
  if (date) {
    const { startTime, absentCutoffTime, endTime } = hours;
    await prisma.classSchedule.create({
      data: { classId: cls.id, date, room: '', note, startTime, absentCutoffTime, endTime }
    });
  }
  return cls;
}
async function addStudent(sectionId: string | null, data: object = {}) {
  const n = ++counter;
  return prisma.student.create({
    data: {
      name: `Student ${n}`,
      studentCode: String(100000 + n),
      passwordHash: await bcrypt.hash(PASSWORD, 4),
      mustChangePassword: false,
      sectionId,
      ...data
    }
  });
}
const addException = (classId: string, studentId: string, type: 'ADDED' | 'DROPPED') =>
  prisma.classException.create({ data: { classId, studentId, type } });

async function readQr(dataUrl: string) {
  const png = Buffer.from(dataUrl.split(',')[1], 'base64');
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return JSON.parse(jsQR(new Uint8ClampedArray(data), info.width, info.height)!.data);
}
async function setupCode(username = 'teacher') {
  const token = await login(username, PASSWORD, 'teacher');
  const res = await api('POST', '/api/teacher/tablets', {}, token);
  assert.equal(res.status, 200, res.data.error);
  const qr = await readQr(res.data.qrImageUrl);
  assert.deepEqual([qr.system, qr.kind], ['EDULECTRICAL', 'tablet-setup']);
  return qr.code as string;
}
async function setUpTablet(username = 'teacher', oldToken?: string) {
  const res = await api('POST', '/api/tablet/setup', { code: await setupCode(username) }, oldToken);
  assert.equal(res.status, 200, res.data.error);
  return res.data.tabletToken as string;
}
let tablet = '';
const checkIn = (studentId: string, classId: string, type = 'In', extra: object = {}, token = tablet) =>
  api('POST', '/api/tablet/attendance', { studentId, password: PASSWORD, classId, type, photo: PHOTO, ...extra }, token);
async function studentQr(studentCode: string) {
  const res = await api(
    'GET',
    '/api/student/checkin-qr',
    undefined,
    await login(studentCode, PASSWORD, 'student')
  );
  const qr = await readQr(res.data.qrImageUrl);
  assert.equal(qr.kind, 'student');
  return qr.code as string;
}
const login = async (username: string, password: string, role: string) =>
  (await api('POST', '/api/auth/login', { username, password, role })).data.token as string;

before(async () => {
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await admin.$executeRawUnsafe(`CREATE DATABASE ${TEST_DB}`);
  execSync('npx prisma migrate deploy', { env, stdio: 'pipe' });
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  await prisma.teacher.createMany({
    data: [
      { id: 'teacher', username: 'teacher', name: 'Teacher', passwordHash },
      { id: 'other', username: 'other', name: 'Other', passwordHash }
    ]
  });
  await prisma.subject.create({
    data: { id: 'subject', name: 'Subject', teachers: { connect: [{ id: 'teacher' }, { id: 'other' }] } }
  });
  await prisma.subject.create({
    data: { id: 'second', name: 'Second', teachers: { connect: { id: 'other' } } }
  });
  await startServer();
  tablet = await setUpTablet();
});

after(async () => {
  await stopServer();
  await prisma.$disconnect();
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${TEST_DB}_old WITH (FORCE)`);
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
  await admin.$disconnect();
});

test('status is Present up to the cutoff and Late after it', () => {
  const hours = { startTime: '08:00', absentCutoffTime: '08:30' };
  assert.equal(statusForTimeIn(hours, '07:10'), 'Present');
  assert.equal(statusForTimeIn(hours, '08:00'), 'Present');
  assert.equal(statusForTimeIn(hours, '08:01'), 'Present');
  assert.equal(statusForTimeIn(hours, '08:30'), 'Present');
  assert.equal(statusForTimeIn(hours, '08:31'), 'Late');
  assert.equal(statusForTimeIn(hours, '16:00'), 'Late');
  assert.equal(statusForTimeIn({ startTime: '1:00 PM', absentCutoffTime: '08:30' }, '13:05'), 'Late');
  assert.equal(statusForTimeIn({}, '13:05'), 'Present');
});

test('the date is the school date, also before 8 AM', () => {
  assert.equal(localDate(new Date('2026-12-07T23:30:00Z')), '2026-12-08');
});

test('the tablet shows the running class, then the next one', () => {
  const at = (time: string) => new Date(`2026-12-08T${time}:00`);
  const cls = (id: string, startTime: string, endTime: string, noClass = false) => ({
    id,
    noClass,
    ...classTimes({ date: '2026-12-08', startTime, endTime })
  });
  const day = [
    cls('math', '08:00', '09:00'),
    cls('holiday', '09:00', '09:10', true),
    cls('wiring', '09:15', '10:00'),
    cls('late', '13:00', '14:00')
  ];
  const show = (time: string) => {
    const { currentClassId, nextClassId } = currentAndNext(day, at(time));
    return [currentClassId, nextClassId];
  };
  assert.deepEqual(show('07:00'), [null, 'math']);
  assert.deepEqual(show('07:30'), ['math', 'wiring']);
  assert.deepEqual(show('08:50'), ['math', 'wiring']); // wiring is open too, but math is running
  assert.deepEqual(show('09:05'), ['wiring', 'late']); // math only takes Time Out
  assert.deepEqual(show('10:20'), ['wiring', 'late']);
  assert.deepEqual(show('10:30'), [null, 'late']);
  assert.deepEqual(show('15:00'), [null, null]);
});

test('a setup code works once, and only until it expires', async () => {
  const code = await setupCode();
  const results = await Promise.all([1, 2, 3].map(() => api('POST', '/api/tablet/setup', { code })));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400, 400]);

  const expired = await setupCode();
  await prisma.tablet.updateMany({
    where: { tokenHash: null },
    data: { codeExpiresAt: new Date(Date.now() - 1000) }
  });
  const late = await api('POST', '/api/tablet/setup', { code: expired });
  assert.deepEqual([late.status, late.data.code], [400, 'SETUP_CODE_INVALID']);

  const replaced = await setupCode();
  await setupCode();
  assert.equal((await api('POST', '/api/tablet/setup', { code: replaced })).status, 400);
  assert.equal((await api('POST', '/api/tablet/setup', {})).status, 400);
});

test("a tablet shows its teacher's schedule and can be removed or replaced", async () => {
  const tomorrow = localDate(new Date(Date.now() + 24 * 60 * 60 * 1000));
  const cls = await addClass({ room: 'Room 1' });
  await prisma.classSchedule.create({
    data: { classId: cls.id, date: tomorrow, room: '', note: 'Holiday', ...LATE }
  });
  const unscheduled = await addClass({ date: null });
  const theirs = await addClass({ teacherId: 'other' });
  const student = await addStudent(cls.sectionId);

  const { data } = await api('POST', '/api/tablet/setup', { code: await setupCode() });
  assert.deepEqual(data.teacher, { id: 'teacher', name: 'Teacher', photo: '' });
  const { state } = data;
  const today = state.classes.find((c: any) => c.id === cls.id);
  assert.equal(today.room, 'Room 1');
  assert.deepEqual(today.students, [
    { id: student.id, studentCode: student.studentCode, name: student.name }
  ]);
  assert.ok(state.teacherClasses.some((c: any) => c.id === unscheduled.id));
  assert.ok(!state.classes.some((c: any) => c.id === unscheduled.id));
  assert.ok(!state.teacherClasses.some((c: any) => c.id === theirs.id));
  const next = state.upcoming.find((c: any) => c.classId === cls.id);
  assert.deepEqual([next.date, next.noClass], [tomorrow, true]);

  // Another teacher's QR code replaces the first teacher
  const second = await setUpTablet('other', data.tabletToken);
  const old = await api('GET', '/api/tablet/state', undefined, data.tabletToken);
  assert.deepEqual([old.status, old.data.code], [401, 'TABLET_REMOVED']);
  const now = await api('GET', '/api/tablet/state', undefined, second);
  assert.equal(now.data.teacher.id, 'other');

  // Removed on the tablet, or disconnected by its own teacher only
  assert.equal((await api('DELETE', '/api/tablet', undefined, second)).status, 200);
  assert.equal((await api('GET', '/api/tablet/state', undefined, second)).status, 401);
  const third = await setUpTablet();
  const teacher = await login('teacher', PASSWORD, 'teacher');
  const { tablets } = (await api('GET', '/api/teacher/tablets', undefined, teacher)).data;
  const path = `/api/teacher/tablets/${tablets[0].id}`;
  await api('DELETE', path, undefined, await login('other', PASSWORD, 'teacher'));
  assert.equal((await api('GET', '/api/tablet/state', undefined, third)).status, 200);
  await api('DELETE', path, undefined, teacher);
  assert.equal((await api('GET', '/api/tablet/state', undefined, third)).status, 401);
});

test('time in is saved as Present, Late or Pending Approval', async () => {
  for (const [hours, expected] of [
    [ON_TIME, 'Present'],
    [LATE, 'Late'],
    [{ ...LATE, requireTeacherApproval: true }, 'Pending Approval']
  ] as const) {
    const cls = await addClass(hours);
    const student = await addStudent(cls.sectionId);
    const res = await checkIn(student.studentCode!, cls.id);
    assert.equal(res.status, 200, res.data.error);
    assert.equal(res.data.record.status, expected);
    assert.equal(res.data.record.date, localDate());
  }
});

test('check-in needs a tablet, a photo and a class that is open', async () => {
  const cls = await addClass();
  const student = await addStudent(cls.sectionId);
  const refused = async (res: Promise<{ status: number; data: any }>, status: number, code: string) => {
    const { status: got, data } = await res;
    assert.deepEqual([got, data.code], [status, code], data.error);
  };
  await refused(checkIn(student.id, cls.id, 'In', {}, 'nonsense'), 401, 'TABLET_REMOVED');
  const signedIn = await login(student.studentCode!, PASSWORD, 'student');
  await refused(checkIn(student.id, cls.id, 'In', {}, signedIn), 401, 'TABLET_REMOVED');
  await refused(checkIn(student.id, cls.id, 'In', { photo: '' }), 400, 'PHOTO_INVALID');
  await refused(checkIn(student.id, cls.id, 'In', { photo: 'https://x.test/a.jpg' }), 400, 'PHOTO_INVALID');
  await refused(checkIn(student.id, cls.id, 'In', { password: 'wrong' }), 401, 'WRONG_PASSWORD');

  const open = async (data: object, status = 409, code = 'CLASS_NOT_OPEN') => {
    const other = await addClass(data);
    const them = await addStudent(other.sectionId);
    await refused(checkIn(them.id, other.id), status, code);
  };
  await open({ date: null });
  await open({ note: 'No Class' });
  await open(ENDED);
  await open({ teacherId: 'other' }); // not this tablet's teacher
  assert.equal((await checkIn(student.id, cls.id)).status, 200);
});

test('one Time In and one Time Out a day, in that order', async () => {
  const cls = await addClass();
  const student = await addStudent(cls.sectionId);
  assert.equal((await checkIn(student.id, cls.id, 'Out')).data.code, 'TIME_IN_FIRST');
  // pressed several times at once
  const results = await Promise.all([1, 2, 3, 4].map(() => checkIn(student.id, cls.id)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409]);
  assert.equal((await checkIn(student.id, cls.id, 'Out')).status, 200);
  assert.equal((await checkIn(student.id, cls.id, 'Out')).data.code, 'ALREADY_RECORDED');
  assert.equal(await prisma.attendanceRecord.count({ where: { studentId: student.id } }), 2);
});

test('a section has several subjects, each with its own teacher and attendance', async () => {
  const first = await addClass();
  const second = await addClass({ sectionId: first.sectionId, subjectId: 'second', teacherId: 'other' });
  const student = await addStudent(first.sectionId);
  const otherTablet = await setUpTablet('other');
  assert.equal((await checkIn(student.id, first.id)).status, 200);
  assert.equal((await checkIn(student.id, second.id)).status, 409);
  assert.equal((await checkIn(student.id, second.id, 'In', {}, otherTablet)).status, 200);

  const token = await login(student.studentCode!, PASSWORD, 'student');
  const history = await api('GET', '/api/student/records', undefined, token);
  assert.deepEqual(
    history.data.records.map((r: any) => `${r.subject}, ${r.teacherName}`).sort(),
    ['Second, Other', 'Subject, Teacher']
  );
  const me = await api('GET', '/api/auth/me', undefined, token);
  assert.equal(me.data.user.classes.length, 2);
  assert.deepEqual(me.data.assignedTeachers.map((t: any) => t.name).sort(), ['Other', 'Teacher']);

  // Each teacher sees only their own class of the section
  const teacher = await api('GET', '/api/state/teacher', undefined, await login('other', PASSWORD, 'teacher'));
  const shared = teacher.data.classes.filter((c: any) => c.sectionId === first.sectionId);
  assert.deepEqual(shared.map((c: any) => [c.id, c.students.length]), [[second.id, 1]]);
});

test('irregular students follow the class list, not only their section', async () => {
  const home = await addClass();
  const away = await addClass();
  const student = await addStudent(home.sectionId);
  assert.equal((await checkIn(student.id, away.id)).data.code, 'NOT_IN_CLASS');

  const teacher = await login('teacher', PASSWORD, 'teacher');
  const other = await login('other', PASSWORD, 'teacher');
  const set = (classId: string, taking: boolean, token = teacher) =>
    api('PUT', `/api/classes/${classId}/students/${student.studentCode}`, { taking }, token);
  assert.equal((await set(away.id, true, other)).status, 403);
  assert.equal((await set(away.id, true)).status, 200);
  assert.equal((await set(home.id, false)).status, 200);
  assert.equal((await checkIn(student.id, home.id)).data.code, 'NOT_IN_CLASS');
  assert.equal((await checkIn(student.id, away.id)).status, 200);

  // Set back to normal, no exception is left
  await set(home.id, true);
  await set(away.id, false);
  assert.equal(await prisma.classException.count({ where: { studentId: student.id } }), 0);
});

test("a student's QR code replaces the password, on one tablet only", async () => {
  const cls = await addClass();
  const student = await addStudent(cls.sectionId);
  const code = await studentQr(student.studentCode!);
  const identify = (body: object, token = tablet) =>
    api('POST', '/api/tablet/identify', { classId: cls.id, ...body }, token);

  const found = await identify({ code });
  assert.equal(found.status, 200, found.data.error);
  assert.equal(found.data.student.name, student.name);
  const { studentToken } = found.data;
  const body = { classId: cls.id, type: 'In', photo: PHOTO, studentToken };
  const send = (extra: object = {}, token = tablet) =>
    api('POST', '/api/tablet/attendance', { ...body, ...extra }, token);

  const secondTablet = await setUpTablet();
  assert.equal((await send({}, secondTablet)).data.code, 'STUDENT_TOKEN_INVALID');
  // the code itself is not enough, and neither signs anyone in
  assert.equal((await send({ studentToken: code })).data.code, 'STUDENT_TOKEN_INVALID');
  for (const token of [code, studentToken, tablet]) {
    assert.ok([401, 403].includes((await api('GET', '/api/auth/me', undefined, token)).status));
  }
  const signIn = await login(student.studentCode!, PASSWORD, 'student');
  assert.equal((await identify({ code: signIn })).data.code, 'STUDENT_QR_INVALID');
  const old = jwt.sign({ sub: student.id, use: 'qr' }, 'test-secret:check-in', { expiresIn: -1 });
  assert.equal((await identify({ code: old })).data.code, 'STUDENT_QR_INVALID');
  assert.equal((await send()).status, 200);

  const outsider = await addStudent(null);
  const theirs = await studentQr(outsider.studentCode!);
  assert.equal((await identify({ code: theirs })).data.code, 'NOT_IN_CLASS');
});

test('a check-in never replaces the profile photo', async () => {
  const cls = await addClass();
  const student = await addStudent(cls.sectionId, { photoUrl: 'profile.jpg' });
  const res = await checkIn(student.id, cls.id);
  assert.equal(res.data.record.photoUrl, PHOTO);
  const saved = await prisma.student.findUnique({ where: { id: student.id } });
  assert.equal(saved!.photoUrl, 'profile.jpg');
});

test('a temporary password must be replaced before anything else', async () => {
  const cls = await addClass();
  const student = await addStudent(cls.sectionId, { mustChangePassword: true });
  assert.equal((await checkIn(student.id, cls.id)).data.code, 'MUST_CHANGE_PASSWORD');

  const token = await login(student.studentCode!, PASSWORD, 'student');
  assert.equal((await api('GET', '/api/student/records', undefined, token)).status, 403);
  assert.equal((await api('GET', '/api/auth/me', undefined, token)).status, 200);

  const change = { currentPassword: PASSWORD, newPassword: 'my-own-password' };
  assert.equal((await api('POST', '/api/auth/change-password', change, token)).status, 200);
  assert.equal((await api('GET', '/api/student/records', undefined, token)).status, 200);
});

test('students who miss a scheduled class are marked Absent once', async () => {
  const yesterday = localDate(new Date(Date.now() - 24 * 60 * 60 * 1000));
  const longAgo = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000);
  const hours = { room: '', startTime: '08:00', absentCutoffTime: '08:30', endTime: '09:00' };
  const addPastClass = async (note = '', createdAt = longAgo) => {
    const cls = await addClass({ date: null });
    await prisma.classSchedule.create({
      data: { classId: cls.id, date: yesterday, note, createdAt, ...hours }
    });
    return cls;
  };
  const cls = await addPastClass();
  const missed = await addStudent(cls.sectionId, { createdAt: longAgo });
  const attended = await addStudent(cls.sectionId, { createdAt: longAgo });
  const enrolledLater = await addStudent(cls.sectionId);
  const notTaking = await addStudent(cls.sectionId, { createdAt: longAgo });
  await addException(cls.id, notTaking.id, 'DROPPED');
  const irregular = await addStudent(null, { createdAt: longAgo });
  await addException(cls.id, irregular.id, 'ADDED');
  await prisma.attendanceRecord.create({
    data: {
      studentId: attended.id,
      classId: cls.id,
      date: yesterday,
      time: '08:00',
      type: 'In',
      status: 'Present'
    }
  });
  const holiday = await addPastClass('Holiday');
  await addStudent(holiday.sectionId, { createdAt: longAgo });
  const addedAfterwards = await addPastClass('', new Date());
  await addStudent(addedAfterwards.sectionId, { createdAt: longAgo });

  assert.equal(await markAbsences(prisma), 2);
  assert.equal(await markAbsences(prisma), 0);
  const records = await prisma.attendanceRecord.findMany({
    where: { status: 'Absent', classId: cls.id }
  });
  assert.deepEqual(records.map((r) => r.studentId).sort(), [missed.id, irregular.id].sort());
  assert.ok(![enrolledLater.id, notTaking.id].includes(records[0].studentId));

  // The teacher can correct it; another teacher cannot
  const fix = { recordId: records[0].id, status: 'Present' };
  const path = '/api/teacher/approve-attendance';
  assert.equal((await api('POST', path, fix, await login('other', PASSWORD, 'teacher'))).status, 403);
  const token = await login('teacher', PASSWORD, 'teacher');
  assert.equal((await api('POST', path, { ...fix, status: 'Nonsense' }, token)).status, 400);
  assert.equal((await api('POST', path, fix, token)).status, 200);
});

test('reports contain every record, for the teacher concerned only', async () => {
  const cls = await addClass();
  const student = await addStudent(cls.sectionId);
  await prisma.attendanceRecord.createMany({
    data: Array.from({ length: 620 }, (_, i) => ({
      studentId: student.id,
      classId: cls.id,
      date: `2025-${i % 2 ? '03' : '04'}-01`,
      time: '08:00',
      type: 'In',
      status: 'Present'
    }))
  });
  const teacher = await login('teacher', PASSWORD, 'teacher');
  const other = await login('other', PASSWORD, 'teacher');
  const adminToken = await login('admin', 'admin-secret', 'admin');
  const count = async (path: string, token: string) =>
    (await api('GET', path, undefined, token)).data.records.length;
  assert.equal(await count('/api/teacher/records?month=2025-03', teacher), 310);
  assert.equal(await count(`/api/teacher/records?studentCode=${student.studentCode}`, teacher), 620);
  assert.equal(await count('/api/teacher/records?month=2025-03', other), 0);
  assert.equal(await count(`/api/admin/students/${student.studentCode}/records`, adminToken), 620);
});

test('nothing is shown without sign-in, and no list holds private data', async () => {
  const paths = ['/api/state/admin', '/api/state/teacher', '/api/student/records', '/api/tablet/state'];
  for (const path of paths) assert.equal((await api('GET', path)).status, 401);
  assert.equal((await api('GET', '/api/state/public')).status, 404);
  const adminToken = await login('admin', 'admin-secret', 'admin');
  const teacher = await login('teacher', PASSWORD, 'teacher');
  const states = [
    await api('GET', '/api/state/admin', undefined, adminToken),
    await api('GET', '/api/state/teacher', undefined, teacher),
    await api('GET', '/api/tablet/state', undefined, tablet)
  ];
  for (const state of states) {
    assert.equal(state.status, 200);
    assert.doesNotMatch(JSON.stringify(state.data), /passwordHash|faceTemplate|tempPasswordEncrypted/);
  }
});

test('the admin can create and assign students, subjects and teachers', async () => {
  const token = await login('admin', 'admin-secret', 'admin');
  const teacher = await api('POST', '/api/admin/teachers', { name: 'New Teacher' }, token);
  assert.equal(teacher.status, 200);
  assert.equal((await api('POST', '/api/admin/teachers', { name: 'new teacher' }, token)).status, 409);
  const teacherId = teacher.data.teacher.id;
  const subject = await api(
    'POST',
    '/api/admin/subjects/bulk',
    { teacherId, subjects: ['Wiring'] },
    token
  );
  const student = await api('POST', '/api/admin/students', { name: 'New Student' }, token);
  assert.ok(student.data.credentials.temporaryPassword);
  // The same subject for a second teacher leaves the first one alone
  await api('POST', '/api/admin/subjects/bulk', { teacherId: 'other', subjects: ['wiring'] }, token);
  const { id, studentCode } = student.data.student;
  assert.equal(id, studentCode);
  const section = await addSection();
  const move = (sectionId: string | null) =>
    api('PUT', `/api/admin/students/${studentCode}/section`, { sectionId }, token);
  assert.equal((await move('nonsense')).status, 404);
  assert.equal((await move(section.id)).status, 200);

  const { data: state } = await api('GET', '/api/state/admin', undefined, token);
  const wiring = state.subjects.find((s: any) => s.id === subject.data.subject.id);
  assert.deepEqual(wiring.teacherIds.sort(), [teacherId, 'other'].sort());
  assert.equal(state.students.find((s: any) => s.id === studentCode).section.name, section.name);
  const remove = () => api('DELETE', `/api/admin/sections/${section.id}`, undefined, token);
  assert.equal((await remove()).status, 409);
  await move(null);
  assert.equal((await remove()).status, 200);
});

test('the admin sees a temporary password until the student changes it', async () => {
  const token = await login('admin', 'admin-secret', 'admin');
  const { data } = await api('POST', '/api/admin/students', { name: 'Temp Password' }, token);
  const code = data.student.studentCode;
  const first = data.credentials.temporaryPassword;
  const shown = async () =>
    (await api('GET', '/api/state/admin', undefined, token)).data.students.find((s: any) => s.id === code)
      .temporaryPassword;
  const renew = (as: string) =>
    api('POST', `/api/admin/students/${code}/temporary-password`, undefined, as);
  assert.equal(await shown(), first);

  assert.equal((await renew(await login('teacher', PASSWORD, 'teacher'))).status, 403);
  const second = (await renew(token)).data.temporaryPassword;
  assert.notEqual(second, first);
  assert.equal(await shown(), second);

  const student = await login(code, second, 'student');
  assert.equal((await api('GET', '/api/auth/me', undefined, student)).data.user.temporaryPassword, undefined);
  const change = { currentPassword: second, newPassword: 'my-own-password' };
  assert.equal((await api('POST', '/api/auth/change-password', change, student)).status, 200);
  assert.equal(await shown(), undefined);
  assert.equal((await renew(token)).status, 409);
  assert.equal((await prisma.student.findUnique({ where: { studentCode: code } }))!.tempPasswordEncrypted, null);
});

test('subjects can be created without a teacher and assigned together', async () => {
  const token = await login('admin', 'admin-secret', 'admin');
  const subjects = ['Bulk One', 'Bulk Two'];
  const teacherIds = async () =>
    (await api('GET', '/api/state/admin', undefined, token)).data.subjects
      .filter((s: any) => subjects.includes(s.name))
      .map((s: any) => s.teacherIds);
  await api('POST', '/api/admin/subjects/bulk', { teacherId: '', subjects }, token);
  assert.deepEqual(await teacherIds(), [[], []]);
  await api('POST', '/api/admin/subjects/bulk', { teacherId: 'other', subjects }, token);
  assert.deepEqual(await teacherIds(), [['other'], ['other']]);
});

test('teachers add their subject to a new or an existing section', async () => {
  const teacher = await login('teacher', PASSWORD, 'teacher');
  const other = await login('other', PASSWORD, 'teacher');
  const create = (body: object, token: string) =>
    api('POST', '/api/classes', { startTime: '08:00', absentCutoffTime: '08:15', endTime: '09:00', ...body }, token);

  assert.equal((await create({ sectionName: 'Earth', subjectId: 'second' }, teacher)).status, 400);
  assert.equal((await create({ sectionName: 'Earth', subjectId: 'subject', endTime: '07:00' }, teacher)).status, 400);
  const first = await create({ sectionName: 'Earth', subjectId: 'subject' }, teacher);
  assert.equal(first.status, 200, first.data.error);
  const { id, sectionId } = first.data.class;
  assert.equal((await create({ sectionName: 'earth', subjectId: 'second' }, other)).status, 409);
  const taken = await create({ sectionId, subjectId: 'subject' }, other);
  assert.equal(taken.status, 409);
  assert.match(taken.data.error, /Teacher/);
  const second = await create({ sectionId, subjectId: 'second' }, other);
  assert.equal(second.status, 200, second.data.error);

  // Dates: several at once, saved again without losing the note, own class only
  const save = (body: object, token = teacher) =>
    api('PUT', `/api/classes/${id}/schedules`, { startTime: '10:00', absentCutoffTime: '10:15', endTime: '11:00', ...body }, token);
  assert.equal((await save({ dates: ['2030-01-01'] }, other)).status, 403);
  assert.equal((await save({ dates: ['someday'] })).status, 400);
  assert.equal((await save({ dates: ['2030-01-01', '2030-01-02'], note: 'Exam' })).status, 200);
  assert.equal((await save({ dates: ['2030-01-01'], startTime: '10:05' })).status, 200);
  const saved = await prisma.classSchedule.findMany({
    where: { classId: id, date: { startsWith: '2030' } },
    orderBy: { date: 'asc' }
  });
  assert.deepEqual(saved.map((s) => [s.startTime, s.note]), [['10:05', 'Exam'], ['10:00', 'Exam']]);

  // A teacher places a student who has no section; only the admin moves one who has
  const student = await addStudent(null);
  const place = (token: string, to = sectionId) =>
    api('PUT', `/api/teacher/students/${student.studentCode}/section`, { sectionId: to }, token);
  assert.equal((await place(teacher, (await addSection()).id)).status, 403);
  assert.equal((await place(teacher)).status, 200);
  assert.equal((await place(other)).status, 409);

  // Deleting one class leaves the section, its students and the other class
  assert.equal((await api('DELETE', `/api/classes/${id}`, undefined, other)).status, 403);
  assert.equal((await api('DELETE', `/api/classes/${id}`, undefined, teacher)).status, 200);
  assert.equal(await prisma.class.count({ where: { sectionId } }), 1);
  assert.equal(await prisma.student.count({ where: { sectionId } }), 1);
});

test('the update to classes keeps the old data', async () => {
  const name = `${TEST_DB}_old`;
  await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
  await admin.$executeRawUnsafe(`CREATE DATABASE ${name}`);
  const oldUrl = new URL(url.href);
  oldUrl.pathname = `/${name}`;
  const migration = (folder: string) =>
    readFileSync(`prisma/db-migrations/${folder}/migration.sql`, 'utf8');
  const hours = `'', '08:00', '08:15', '09:00'`;
  const sql = [
    migration('0_init'),
    migration('1_notes_and_requests'),
    migration('2_late_absent_qr_limits'),
    `INSERT INTO "Teacher" ("id", "username", "name", "passwordHash") VALUES ('t', 't', 'T', 'x');
     INSERT INTO "Subject" ("id", "name", "teacherId") VALUES ('math', 'Math', 't');
     INSERT INTO "Section" ("id", "name", "subjectId", "teacherId", "startTime", "requireTeacherApproval")
       VALUES ('earth', 'Earth', 'math', 't', '08:00', true);
     INSERT INTO "Student" ("id", "name", "passwordHash", "teacherId", "subjectId", "sectionId")
       VALUES ('s', 'S', 'x', 't', 'math', 'earth');
     INSERT INTO "SectionSchedule"
       ("id", "sectionId", "date", "room", "startTime", "absentCutoffTime", "endTime", "createdAt", "note")
       VALUES ('older', 'earth', '2026-12-01', ${hours}, '2026-11-01', ''),
              ('newer', 'earth', '2026-12-01', ${hours}, '2026-11-02', 'Exam');
     INSERT INTO "AttendanceRecord" ("id", "studentId", "sectionId", "type", "status", "date", "time")
       VALUES ('r', 's', 'earth', 'In', 'Present', '2026-12-01', '08:00');`,
    migration('3_classes_and_tablets'),
    migration('4_temporary_password')
  ].join('\n');
  execSync(`npx prisma db execute --stdin --url "${oldUrl.href}"`, { input: sql, stdio: 'pipe' });

  const old = new PrismaClient({ datasourceUrl: oldUrl.href });
  try {
    const student = await old.student.findUniqueOrThrow({
      where: { id: 's' },
      include: {
        section: { include: { classes: { include: { subject: true, teacher: true, schedules: true } } } },
        records: true
      }
    });
    const [cls] = student.section!.classes;
    assert.equal(student.section!.name, 'Earth');
    assert.deepEqual([cls.subject!.name, cls.teacher!.name], ['Math', 'T']);
    assert.deepEqual([cls.startTime, cls.requireTeacherApproval], ['08:00', true]);
    assert.deepEqual(cls.schedules.map((s) => [s.id, s.note]), [['newer', 'Exam']]);
    assert.deepEqual(student.records.map((r) => [r.id, r.classId]), [['r', cls.id]]);
    assert.equal(await old.subject.count({ where: { teachers: { some: { id: 't' } } } }), 1);
  } finally {
    await old.$disconnect();
  }
});

test('wrong passwords on a tablet block that student only', async () => {
  const cls = await addClass();
  const student = await addStudent(cls.sectionId);
  const classmate = await addStudent(cls.sectionId);
  const code = await studentQr(student.studentCode!);
  for (let i = 0; i < 10; i++) {
    const res = await checkIn(student.id, cls.id, 'In', { password: 'wrong' });
    assert.equal(res.data.code, 'WRONG_PASSWORD');
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal((await checkIn(student.id, cls.id)).data.code, 'TOO_MANY_ATTEMPTS');
  assert.equal((await checkIn(classmate.id, cls.id)).status, 200);
  // their own QR code still works
  const { data } = await api('POST', '/api/tablet/identify', { classId: cls.id, code }, tablet);
  const body = { classId: cls.id, type: 'In', photo: PHOTO, studentToken: data.studentToken };
  assert.equal((await api('POST', '/api/tablet/attendance', body, tablet)).status, 200);
});

test('the wrong-password lockout survives a restart', async () => {
  const section = await addSection();
  const student = await addStudent(section.id);
  const attempt = (password: string) =>
    api('POST', '/api/auth/login', { username: student.studentCode, password, role: 'student' });
  for (let i = 0; i < 10; i++) {
    assert.equal((await attempt('wrong')).status, 401);
    // the attempt is stored just after the answer is sent
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  assert.equal((await attempt(PASSWORD)).status, 429);
  await stopServer();
  await startServer();
  assert.equal((await attempt(PASSWORD)).status, 429);
});

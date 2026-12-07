import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  try {
    await prisma.$connect();

    const teachers = await prisma.teacher.findMany({
      select: { id: true, name: true, username: true, email: true }
    });

    const subjects = await prisma.subject.findMany({
      select: { id: true, name: true, teacherId: true }
    });

    const sections = await prisma.section.findMany({
      select: {
        id: true,
        name: true,
        teacherId: true,
        subjectId: true,
        _count: { select: { students: true } }
      }
    });

    const students = await prisma.student.findMany({
      select: {
        id: true,
        name: true,
        username: true,
        sectionId: true,
        subjectId: true,
        section: { select: { name: true, teacherId: true } },
        subject: { select: { name: true, teacherId: true } }
      },
      orderBy: { name: 'asc' }
    });

    console.log('=== TEACHERS ===');
    console.table(teachers);

    console.log('=== SUBJECTS ===');
    console.table(subjects);

    console.log('=== SECTIONS ===');
    console.table(
      sections.map((s) => ({
        id: s.id,
        name: s.name,
        teacherId: s.teacherId,
        subjectId: s.subjectId,
        studentCount: s._count.students
      }))
    );

    console.log('=== ALL STUDENTS ===');
    console.table(
      students.map((st) => ({
        id: st.id,
        name: st.name,
        username: st.username,
        sectionId: st.sectionId,
        sectionName: st.section?.name || null,
        subjectId: st.subjectId,
        subjectName: st.subject?.name || null
      }))
    );

    const nameCounts = new Map<string, number>();
    for (const st of students) {
      const key = String(st.name || '').trim().toLowerCase();
      nameCounts.set(key, (nameCounts.get(key) || 0) + 1);
    }

    const duplicates = students.filter(
      (st) => (nameCounts.get(String(st.name || '').trim().toLowerCase()) || 0) > 1
    );

    console.log('=== DUPLICATE NAME STUDENTS ===');
    console.table(
      duplicates.map((st) => ({
        id: st.id,
        name: st.name,
        sectionId: st.sectionId,
        sectionName: st.section?.name || null,
        subjectId: st.subjectId,
        subjectName: st.subject?.name || null
      }))
    );
  } catch (err) {
    console.error('Database check error:', err);
  } finally {
    await prisma.$disconnect();
  }
}

main();

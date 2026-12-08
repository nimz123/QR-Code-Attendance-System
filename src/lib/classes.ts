// Who is in which class. A class has the students of its section, without those who do not
// take it (DROPPED) and with those who come from another section (ADDED).
import type { Prisma } from '@prisma/client';

export function studentsOfClass(cls: { id: string; sectionId: string }): Prisma.StudentWhereInput {
  return {
    isActive: true,
    OR: [
      {
        sectionId: cls.sectionId,
        exceptions: { none: { classId: cls.id, type: 'DROPPED' } }
      },
      { exceptions: { some: { classId: cls.id, type: 'ADDED' } } }
    ]
  };
}

export function classesOfStudent(student: {
  id: string;
  sectionId: string | null;
}): Prisma.ClassWhereInput {
  return {
    OR: [
      ...(student.sectionId
        ? [
            {
              sectionId: student.sectionId,
              exceptions: { none: { studentId: student.id, type: 'DROPPED' as const } }
            }
          ]
        : []),
      { exceptions: { some: { studentId: student.id, type: 'ADDED' } } }
    ]
  };
}

export function studentsOfTeacher(teacherId: string): Prisma.StudentWhereInput {
  return {
    isActive: true,
    OR: [
      { section: { classes: { some: { teacherId } } } },
      { exceptions: { some: { type: 'ADDED', class: { teacherId } } } }
    ]
  };
}

// The same rule for rows that are already loaded
export function isInClass(
  student: { id: string; sectionId: string | null },
  cls: { sectionId: string; exceptions: { studentId: string; type: string }[] }
): boolean {
  const exception = cls.exceptions.find((e) => e.studentId === student.id);
  return exception ? exception.type === 'ADDED' : student.sectionId === cls.sectionId;
}

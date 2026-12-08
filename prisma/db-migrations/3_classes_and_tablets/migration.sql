-- Until now a section could have one subject and one teacher. A section becomes a group of
-- students, and each of its subjects a "class" with its own teacher, hours and attendance.
-- Every old section gives one section and one class with the same id, so nothing loses its link.

-- CreateTable
CREATE TABLE "Class" (
    "id" TEXT NOT NULL,
    "sectionId" TEXT NOT NULL,
    "subjectId" TEXT,
    "teacherId" TEXT,
    "room" TEXT,
    "startTime" TEXT,
    "endTime" TEXT,
    "absentCutoffTime" TEXT,
    "requireTeacherApproval" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Class_pkey" PRIMARY KEY ("id")
);

INSERT INTO "Class" ("id", "sectionId", "subjectId", "teacherId", "room", "startTime", "endTime",
                     "absentCutoffTime", "requireTeacherApproval", "createdAt")
SELECT "id", "id", "subjectId", "teacherId", "room", "startTime", "endTime",
       "absentCutoffTime", "requireTeacherApproval", "createdAt"
FROM "Section";

-- Several teachers can teach the same subject
CREATE TABLE "_SubjectToTeacher" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_SubjectToTeacher_AB_pkey" PRIMARY KEY ("A","B")
);

INSERT INTO "_SubjectToTeacher" ("A", "B")
SELECT "id", "teacherId" FROM "Subject" WHERE "teacherId" IS NOT NULL
UNION
SELECT "subjectId", "teacherId" FROM "Section"
WHERE "subjectId" IS NOT NULL AND "teacherId" IS NOT NULL;

-- Schedules and records belong to a class
ALTER TABLE "SectionSchedule" DROP CONSTRAINT "SectionSchedule_sectionId_fkey";
ALTER TABLE "SectionSchedule" RENAME TO "ClassSchedule";
ALTER TABLE "ClassSchedule" RENAME COLUMN "sectionId" TO "classId";
ALTER TABLE "ClassSchedule" RENAME CONSTRAINT "SectionSchedule_pkey" TO "ClassSchedule_pkey";
ALTER INDEX "SectionSchedule_date_idx" RENAME TO "ClassSchedule_date_idx";
DROP INDEX "SectionSchedule_sectionId_idx";

-- Only the newest entry of a date was ever used
DELETE FROM "ClassSchedule" a USING "ClassSchedule" b
WHERE a."classId" = b."classId" AND a."date" = b."date"
  AND (a."createdAt", a."id") < (b."createdAt", b."id");
CREATE UNIQUE INDEX "ClassSchedule_classId_date_key" ON "ClassSchedule"("classId", "date");

ALTER TABLE "AttendanceRecord" DROP CONSTRAINT "AttendanceRecord_sectionId_fkey";
ALTER TABLE "AttendanceRecord" RENAME COLUMN "sectionId" TO "classId";
ALTER INDEX "AttendanceRecord_sectionId_date_idx" RENAME TO "AttendanceRecord_classId_date_idx";

-- Remove what moved to the class
ALTER TABLE "Section" DROP CONSTRAINT "Section_subjectId_fkey";
ALTER TABLE "Section" DROP CONSTRAINT "Section_teacherId_fkey";
DROP INDEX "Section_teacherId_idx";
DROP INDEX "Section_subjectId_idx";
ALTER TABLE "Section" DROP COLUMN "absentCutoffTime",
DROP COLUMN "endTime",
DROP COLUMN "requireQr",
DROP COLUMN "requireTeacherApproval",
DROP COLUMN "room",
DROP COLUMN "startTime",
DROP COLUMN "subjectId",
DROP COLUMN "teacherId";

ALTER TABLE "Subject" DROP CONSTRAINT "Subject_teacherId_fkey";
DROP INDEX "Subject_teacherId_idx";
ALTER TABLE "Subject" DROP COLUMN "teacherId";

ALTER TABLE "Student" DROP CONSTRAINT "Student_teacherId_fkey";
ALTER TABLE "Student" DROP CONSTRAINT "Student_subjectId_fkey";
DROP INDEX "Student_teacherId_sectionId_idx";
DROP INDEX "Student_subjectId_idx";
ALTER TABLE "Student" DROP COLUMN "subjectId",
DROP COLUMN "teacherId";

-- Students who take a class of another section, or do not take one of their own
CREATE TYPE "ClassExceptionType" AS ENUM ('ADDED', 'DROPPED');

CREATE TABLE "ClassException" (
    "classId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "type" "ClassExceptionType" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ClassException_pkey" PRIMARY KEY ("classId","studentId")
);

-- Check-in tablets replace the attendance QR code on the teacher's screen
DROP TABLE "QRSession";

CREATE TABLE "Tablet" (
    "id" TEXT NOT NULL,
    "teacherId" TEXT NOT NULL,
    "codeHash" TEXT,
    "codeExpiresAt" TIMESTAMP(3),
    "tokenHash" TEXT,
    "connectedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Tablet_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Class_teacherId_idx" ON "Class"("teacherId");
CREATE INDEX "Class_subjectId_idx" ON "Class"("subjectId");
CREATE UNIQUE INDEX "Class_sectionId_subjectId_key" ON "Class"("sectionId", "subjectId");
CREATE INDEX "ClassException_studentId_idx" ON "ClassException"("studentId");
CREATE UNIQUE INDEX "Tablet_codeHash_key" ON "Tablet"("codeHash");
CREATE UNIQUE INDEX "Tablet_tokenHash_key" ON "Tablet"("tokenHash");
CREATE INDEX "Tablet_teacherId_idx" ON "Tablet"("teacherId");
CREATE INDEX "_SubjectToTeacher_B_index" ON "_SubjectToTeacher"("B");
CREATE INDEX "Student_sectionId_idx" ON "Student"("sectionId");

-- AddForeignKey
ALTER TABLE "Class" ADD CONSTRAINT "Class_sectionId_fkey" FOREIGN KEY ("sectionId") REFERENCES "Section"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Class" ADD CONSTRAINT "Class_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Class" ADD CONSTRAINT "Class_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ClassException" ADD CONSTRAINT "ClassException_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassException" ADD CONSTRAINT "ClassException_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ClassSchedule" ADD CONSTRAINT "ClassSchedule_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Tablet" ADD CONSTRAINT "Tablet_teacherId_fkey" FOREIGN KEY ("teacherId") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AttendanceRecord" ADD CONSTRAINT "AttendanceRecord_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "_SubjectToTeacher" ADD CONSTRAINT "_SubjectToTeacher_A_fkey" FOREIGN KEY ("A") REFERENCES "Subject"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "_SubjectToTeacher" ADD CONSTRAINT "_SubjectToTeacher_B_fkey" FOREIGN KEY ("B") REFERENCES "Teacher"("id") ON DELETE CASCADE ON UPDATE CASCADE;

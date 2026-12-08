-- A section can insist on the teacher's QR code
ALTER TABLE "Section" ADD COLUMN "requireQr" BOOLEAN NOT NULL DEFAULT false;

-- Set once the students who missed a class have been recorded as Absent
ALTER TABLE "SectionSchedule" ADD COLUMN "absencesMarkedAt" TIMESTAMP(3);

-- Classes before this update are left as they are
UPDATE "SectionSchedule" SET "absencesMarkedAt" = CURRENT_TIMESTAMP
WHERE "date" < to_char(now() AT TIME ZONE 'Asia/Manila', 'YYYY-MM-DD');

-- CreateTable
CREATE TABLE "FailedAttempt" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FailedAttempt_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "SectionSchedule_date_idx" ON "SectionSchedule"("date");

-- CreateIndex
CREATE INDEX "AttendanceRecord_sectionId_date_idx" ON "AttendanceRecord"("sectionId", "date");

-- DropIndex (covered by the index above)
DROP INDEX "AttendanceRecord_sectionId_idx";

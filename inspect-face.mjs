import { PrismaClient } from '@prisma/client';

const p = new PrismaClient();

try {
  const rows = await p.student.findMany({
    take: 25,
    orderBy: { createdAt: 'desc' },
  });
  console.table(
    rows.map((r) => ({
      id: r.id,
      code: r.studentCode,
      name: r.name,
      status: r.faceVerificationStatus,
      registeredAt: r.faceRegisteredAt,
      lastVerifiedAt: r.faceLastVerifiedAt,
      hasTemplate: Boolean(r.faceTemplateEncrypted),
      hasPhoto: Boolean(r.photoUrl),
    }))
  );
} finally {
  await p.$disconnect();
}

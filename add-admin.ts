import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function run() {
  const hashedPassword = await bcrypt.hash('changeme123', 10);

  const admin = await prisma.teacher.upsert({
    where: { username: 'admin' },
    update: { passwordHash: hashedPassword },
    create: {
      name: 'System Administrator',
      username: 'admin',
      passwordHash: hashedPassword,
    },
  });

  console.log('✅ Admin (Teacher model) account ready:', admin.username);
}

run()
  .catch((e) => console.error('❌ Error:', e))
  .finally(async () => await prisma.$disconnect());
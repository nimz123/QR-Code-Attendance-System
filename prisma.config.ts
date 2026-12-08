import 'dotenv/config';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: path.join('prisma', 'schema.prisma'),
  migrations: {
    // prisma/migrations holds outdated files from an older schema and is not used
    path: path.join('prisma', 'db-migrations')
  }
});

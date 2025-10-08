import { neon } from '@neondatabase/serverless';
export function createSql(databaseUrl) {
  if (!databaseUrl) throw new Error('DATABASE_URL no configurada');
  return neon(databaseUrl);
}
import { execSync } from 'child_process';

export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://transitpro:transitpro@127.0.0.1:5433/transitpro_test';
  const host = new URL(url).hostname;
  // The tests empty the database: never the shared one in the cloud
  if (!['localhost', '127.0.0.1', 'postgres', 'db'].includes(host)) throw new Error(`Refusing to run the tests on ${host}`);
  if (!/test/.test(new URL(url).pathname)) throw new Error('The test database name must contain "test"');
  execSync('npx prisma migrate deploy', { stdio: 'pipe', env: { ...process.env, DATABASE_URL: url } });
}

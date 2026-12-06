// Container start: database migrations first, then the API. If a migration fails, the new version does not start
// and the host keeps the old one online. Values may come from the host's secret file (see src/config/env.ts).
const { existsSync } = require('fs');
const { execSync } = require('child_process');
const dotenv = require('dotenv');

const secretFile = '/etc/secrets/production.env';
if (existsSync(secretFile)) dotenv.config({ path: secretFile, quiet: true });

execSync('npx prisma migrate deploy', { stdio: 'inherit', env: process.env });
require('../dist/server.js');

import { execFileSync } from 'child_process';
import path from 'path';
import { ROOT } from './index';

const schema = path.join(ROOT, 'packages', 'db', 'prisma', 'schema.prisma');
const prismaBin = require.resolve('prisma/build/index.js', { paths: [path.join(ROOT, 'packages', 'db')] });
execFileSync(process.execPath, [prismaBin, 'migrate', process.argv[2] === 'status' ? 'status' : 'deploy', '--schema', schema], { stdio: 'inherit', env: process.env });

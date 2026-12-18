import { runAll } from './harness';

export async function run(): Promise<void> {
  if (process.env.PYN_SUITE === 'serverless') require('./serverless');
  else require('./server');
  await runAll();
}

import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { withHolderListing } from './holder-build';

const next = createRequire(import.meta.url).resolve('next/dist/bin/next');

process.exitCode = await withHolderListing((path) => {
  const result = spawnSync(
    process.execPath,
    [next, 'build', ...process.argv.slice(2)],
    {
      stdio: 'inherit',
      env: { ...process.env, WALLETLINK_HOLDER_BUILD_FILE: path },
    }
  );
  if (result.error) throw result.error;
  return result.status ?? 1;
});

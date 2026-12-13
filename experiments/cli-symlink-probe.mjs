// Usage: node experiments/cli-symlink-probe.mjs
//        deno run -A experiments/cli-symlink-probe.mjs
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const fixture = mkdtempSync(join(tmpdir(), 'cli-symlink-probe-'));
try {
  const link = join(fixture, 'any-ai-api');
  symlinkSync(resolve('bin/any-ai-api.js'), link);
  const result = spawnSync(
    process.execPath,
    [...(globalThis.Deno ? ['run', '-A', '--ext=js'] : []), link, '--version'],
    { encoding: 'utf8', timeout: 15000 }
  );
  console.log({
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
  });
} finally {
  rmSync(fixture, { recursive: true, force: true });
}

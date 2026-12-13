import { describe, it, expect } from 'test-anywhere';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

import { itUnless, sandboxed } from './helpers/skip.js';

const packageJson = JSON.parse(readFileSync('package.json', 'utf8'));
const lockJson = JSON.parse(readFileSync('package-lock.json', 'utf8'));

function windowsSymlinkSkipReason() {
  if (sandboxed || process.platform !== 'win32') {
    return null;
  }
  const fixture = mkdtempSync(join(tmpdir(), 'symlink-permission-'));
  try {
    symlinkSync(resolve('bin/any-ai-api.js'), join(fixture, 'bin'));
    return null;
  } catch (error) {
    if (error.code === 'EPERM') {
      return 'Windows file symlinks require developer mode or administrator privileges';
    }
    throw error;
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
}

const symlinkSkipReason = windowsSymlinkSkipReason();

describe('publishable package metadata', () => {
  it('uses the published link-assistant package name', () => {
    expect(packageJson.name).toBe('@link-assistant/any-ai-api');
    expect(packageJson.publishConfig).toEqual({ access: 'public' });
    expect(lockJson.name).toBe('@link-assistant/any-ai-api');
    expect(lockJson.packages[''].name).toBe('@link-assistant/any-ai-api');
  });

  it('defines a globally installable CLI command', () => {
    expect(packageJson.bin).toEqual({
      'any-ai-api': './bin/any-ai-api.js',
    });
    expect(lockJson.packages[''].bin).toEqual({
      'any-ai-api': 'bin/any-ai-api.js',
    });
    expect(existsSync('bin/any-ai-api.js')).toBe(true);
  });

  it('points the repository field at the any-ai-api repository', () => {
    expect(packageJson.repository.url).toBe(
      'git+https://github.com/link-assistant/any-ai-api.git'
    );
  });

  itUnless(
    sandboxed,
    symlinkSkipReason,
    globalThis.Deno &&
      'Deno resolves relative imports from the bin symlink directory'
  )('runs when invoked through an npm-style bin symlink', () => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'any-ai-api-'));
    const linkPath = join(tempRoot, 'any-ai-api');

    try {
      symlinkSync(resolve('bin/any-ai-api.js'), linkPath);
      const result = spawnSync(
        process.execPath,
        [...(globalThis.Deno ? ['run', '-A'] : []), linkPath, '--version'],
        { encoding: 'utf8' }
      );

      expect(result.status).toBe(0);
      expect(result.stdout.trim()).toBe(packageJson.version);
      expect(result.stderr).toBe('');
    } finally {
      rmSync(tempRoot, { force: true, recursive: true });
    }
  });

  it('publishes only the package runtime surface', () => {
    expect(packageJson.files).toEqual([
      'bin/',
      'src/',
      'CHANGELOG.md',
      'LICENSE',
      'README.md',
    ]);
  });
});

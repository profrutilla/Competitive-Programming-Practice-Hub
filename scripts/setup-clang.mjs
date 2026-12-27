import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const release = 'https://github.com/profrutilla/Competitive-Programming-Practice-Hub/releases/download/clang-assets-v1/clang-assets.zip';
const sha256 = '720755b71f21bdb43273c9d608d3865d9962d26c23a985df8e4069387746c022';
const destination = fileURLToPath(new URL('../js/clang/', import.meta.url));

async function setup(args) {
  if (args.length !== 0 && (args.length !== 2 || args[0] !== '--from' || !args[1])) {
    throw new Error('Usage: node scripts/setup-clang.mjs [--from <path-to-clang-assets.zip>]');
  }
  const temp = await mkdtemp(join(tmpdir(), 'cf-practice-clang-'));
  try {
    const archive = join(temp, 'clang-assets.zip');
    if (args.length) {
      const source = resolve(args[1]);
      console.log(`Using local archive: ${source}`);
      await cp(source, archive);
    } else {
      console.log(`Downloading ${release}`);
      const response = await fetch(release);
      if (!response.ok) {
        throw new Error(`Download failed (HTTP ${response.status}). If you have the release archive locally, pass --from <path>.`);
      }
      await pipeline(response.body, createWriteStream(archive));
    }

    const hash = createHash('sha256');
    for await (const chunk of createReadStream(archive)) hash.update(chunk);
    if (hash.digest('hex') !== sha256) throw new Error('SHA-256 mismatch; no compiler assets were installed.');
    console.log('Compiler archive SHA-256 verified.');

    const staging = join(temp, 'clang');
    await mkdir(staging);
    const [command, flags] = process.platform === 'win32'
      ? ['tar.exe', ['-xf', archive, '-C', staging]]
      : ['unzip', ['-q', archive, '-d', staging]];
    const result = spawnSync(command, flags, { stdio: 'inherit' });
    if (result.error) throw new Error(`Could not run ${command}: ${result.error.message}`);
    if (result.status !== 0) throw new Error(`${command} could not extract the compiler archive.`);

    await cp(staging, destination, { recursive: true });
    console.log('Compiler assets installed in js/clang/.');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

try {
  await setup(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

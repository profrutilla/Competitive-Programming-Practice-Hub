import { spawnSync } from 'node:child_process';
import { existsSync, globSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));

function manifestPaths(manifest) {
  const icons = (value) => typeof value === 'string' ? [value] : Object.values(value ?? {});
  return [
    ...icons(manifest.icons),
    manifest.background?.service_worker,
    ...icons(manifest.action?.default_icon),
    manifest.action?.default_popup,
    manifest.options_page,
    manifest.options_ui?.page,
    manifest.devtools_page,
    manifest.side_panel?.default_path,
    ...Object.values(manifest.chrome_url_overrides ?? {}),
    ...(manifest.content_scripts ?? []).flatMap(({ js = [], css = [] }) => [...js, ...css]),
    ...(manifest.web_accessible_resources ?? []).flatMap(({ resources = [] }) => resources),
  ].filter((path) => path !== undefined);
}

function checkManifest() {
  const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  if (manifest?.manifest_version !== 3) throw new Error('Expected a Manifest V3 extension.');
  const paths = new Set(manifestPaths(manifest));
  let deferred = 0;
  for (const path of paths) {
    if (typeof path !== 'string' || !path || path.includes('\\') || path.split('/').includes('..')) {
      throw new Error(`Invalid manifest path: ${path}`);
    }
    const localPath = path.replace(/^\/+/, '');
    const target = resolve(root, localPath);
    if (!target.startsWith(resolve(root) + sep)) throw new Error(`Invalid manifest path: ${path}`);
    if (localPath.includes('*') ? globSync(localPath, { cwd: root }).length > 0
      : existsSync(target) && statSync(target).isFile()) continue;
    if (localPath.startsWith('js/clang/')) { deferred++; continue; }
    throw new Error(`Missing manifest resource: ${path}`);
  }
  console.log(`Manifest: ${paths.size - deferred} local resources verified.`);
  if (deferred) console.log(`Manifest: ${deferred} optional compiler resources not installed; run scripts/setup-clang.mjs.`);
}

function* javascriptFiles(dir, relative = '') {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = relative ? `${relative}/${entry.name}` : entry.name;
    if (['.git', 'vendor', 'js/clang'].includes(path)) continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) yield* javascriptFiles(file, path);
    else if (entry.isFile() && path.endsWith('.js')) yield file;
  }
}

function runNode(args, failure) {
  const result = spawnSync(process.execPath, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(failure);
}

try {
  checkManifest();
  const files = [...javascriptFiles(root)];
  for (const file of files) {
    runNode(['--check', file], `Syntax check failed: ${file}`);
  }
  console.log(`JavaScript: ${files.length} first-party files passed syntax checks.`);
  runNode(['--test', ...['codeforces', 'security', 'bug-review'].map((name) => join(root, 'scripts', `${name}.test.mjs`))], 'Extension tests failed.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

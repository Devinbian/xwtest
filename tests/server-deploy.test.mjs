import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access, chmod, cp, readdir, utimes, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { createHash } from 'node:crypto';

const script = path.resolve('scripts/deploy/deploy-server.sh');
const revision = 'a'.repeat(40);

async function fixture(t, { failHealth = false, missingPage = false, staged = false, corrupt = false, missingFile = false } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'xwtest-deploy-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ['xwtest/data', 'xwtest/assets', 'build/products', 'build/contact', 'bin']) {
    await mkdir(path.join(root, dir), { recursive: true });
  }
  const put = (file, content) => writeFile(path.join(root, file), content);
  await put('xwtest/index.html', 'previous homepage');
  await put('xwtest/data/hot-products.json', '{"keep":"runtime data"}');
  await put('xwtest/assets/previous.js', 'previous asset');
  await put('build/index.html', 'new homepage');
  await put('xwtest/logo.svg', 'old-logo');
  await put('build/logo.svg', 'new-logo');
  for (const file of ['xwtest/logo.svg', 'build/logo.svg']) {
    await utimes(path.join(root, file), 1700000000, 1700000000);
  }
  await put('build/products/index.html', 'products');
  if (!missingPage) await put('build/contact/index.html', 'contact');
  await put('build/deploy-version.txt', `${revision}\n`);
  await put('bin/curl', `#!/usr/bin/env bash
if [[ "${failHealth}" == true ]]; then exit 22; fi
if [[ "$*" == *deploy-version.txt* ]]; then printf '%s\\n' '${revision}'; fi
`);
  await chmod(path.join(root, 'bin/curl'), 0o755);
  const archive = path.join(root, 'site.tar.gz');
  assert.equal(spawnSync('tar', ['-czf', archive, '-C', path.join(root, 'build'), '.']).status, 0);
  let artifact = archive;
  if (staged) {
    artifact = path.join(root, 'xwtest-deploy/123-1/site');
    await cp(path.join(root, 'build'), artifact, { recursive: true });
    const entries = await readdir(artifact, { recursive: true, withFileTypes: true });
    const sums = [];
    for (const entry of entries.filter(entry => entry.isFile())) {
      const file = path.join(entry.parentPath, entry.name);
      sums.push(`${createHash('sha256').update(await readFile(file)).digest('hex')}  ./${path.relative(artifact, file)}`);
    }
    await put('xwtest-deploy/123-1/SHA256SUMS', sums.join('\n') + '\n');
    if (corrupt) await put('xwtest-deploy/123-1/site/index.html', 'corrupted upload');
    if (missingFile) await rm(path.join(artifact, 'products/index.html'));
  }
  const result = spawnSync('bash', [script, artifact, '123-1', revision], {
    encoding: 'utf8',
    env: { ...process.env, DEPLOY_ROOT: root, PATH: `${root}/bin:${process.env.PATH}` },
  });
  return { root, result, read: file => readFile(path.join(root, file), 'utf8') };
}

test('服务器发布保留运行时热门数据及旧资源，并备份旧前端', async t => {
  const { result, read } = await fixture(t);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await read('xwtest/index.html'), 'new homepage');
  assert.equal(await read('xwtest/logo.svg'), 'new-logo');
  assert.equal(await read('xwtest/data/hot-products.json'), '{"keep":"runtime data"}');
  assert.equal(await read('xwtest/assets/previous.js'), 'previous asset');
  assert.equal(await read('xwtest-backups/123-1/index.html'), 'previous homepage');
  assert.equal(await read('xwtest/deploy-version.txt'), `${revision}\n`);
});

test('线上检查失败时恢复旧首页，不覆盖热门数据', async t => {
  const { root, result, read } = await fixture(t, { failHealth: true });
  assert.equal(result.status, 22, result.stderr);
  assert.match(result.stderr, /restoring frontend/);
  assert.equal(await read('xwtest/index.html'), 'previous homepage');
  assert.equal(await read('xwtest/logo.svg'), 'old-logo');
  assert.equal(await read('xwtest/data/hot-products.json'), '{"keep":"runtime data"}');
  await assert.rejects(access(path.join(root, 'xwtest/deploy-version.txt')));
});

test('缺少核心页面的产物在修改线上文件前被拒绝', async t => {
  const { root, result, read } = await fixture(t, { missingPage: true });
  assert.notEqual(result.status, 0);
  assert.equal(await read('xwtest/index.html'), 'previous homepage');
  assert.equal(await read('xwtest/logo.svg'), 'old-logo');
  await assert.rejects(access(path.join(root, 'xwtest-backups/123-1')));
});

test('增量暂存目录通过 SHA-256 校验后发布，并清理暂存文件', async t => {
  const { root, result, read } = await fixture(t, { staged: true });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /SHA-256 verification passed/);
  assert.equal(await read('xwtest/index.html'), 'new homepage');
  assert.equal(await read('xwtest/logo.svg'), 'new-logo');
  assert.equal(await read('xwtest/data/hot-products.json'), '{"keep":"runtime data"}');
  assert.equal(await read('xwtest/assets/previous.js'), 'previous asset');
  await assert.rejects(access(path.join(root, 'xwtest-deploy/123-1/site')));
});

test('增量发布健康检查失败仍可恢复旧前端', async t => {
  const { root, result, read } = await fixture(t, { staged: true, failHealth: true });
  assert.equal(result.status, 22, result.stderr);
  assert.equal(await read('xwtest/index.html'), 'previous homepage');
  assert.equal(await read('xwtest/logo.svg'), 'old-logo');
  await assert.rejects(access(path.join(root, 'xwtest/deploy-version.txt')));
});

for (const failure of ['corrupt', 'missingFile']) {
  test(`上传文件${failure === 'corrupt' ? '损坏' : '缺失'}时不备份、不修改线上目录`, async t => {
    const { root, result, read } = await fixture(t, { staged: true, [failure]: true });
    assert.notEqual(result.status, 0);
    assert.equal(await read('xwtest/index.html'), 'previous homepage');
    assert.equal(await read('xwtest/logo.svg'), 'old-logo');
    await assert.rejects(access(path.join(root, 'xwtest-backups/123-1')));
  });
}

test('增量传输复用未改资源，识别同大小同时间的 Logo 修改，且暂存目录独立', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'xwtest-rsync-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const dir of ['live', 'build', 'stage']) await mkdir(path.join(root, dir));
  const largeAsset = Buffer.alloc(1024 * 1024, 'a');
  for (const dir of ['live', 'build']) {
    await writeFile(path.join(root, dir, 'unchanged.bin'), largeAsset);
    await writeFile(path.join(root, dir, 'logo.svg'), dir === 'live' ? 'old-logo' : 'new-logo');
    await utimes(path.join(root, dir, 'logo.svg'), 1700000000, 1700000000);
  }
  // A fresh checkout changes timestamps even when the content stays identical.
  await utimes(path.join(root, 'live/unchanged.bin'), 1600000000, 1600000000);
  const result = spawnSync('rsync', [
    '-rltz', '--checksum', '--no-whole-file', `--copy-dest=${root}/live`,
    '--stats', `${root}/build/`, `${root}/stage/`,
  ], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(await readFile(path.join(root, 'stage/logo.svg'), 'utf8'), 'new-logo');
  assert.deepEqual(await readFile(path.join(root, 'stage/unchanged.bin')), largeAsset);
  const transferred = result.stdout.match(/Total transferred file size: ([\d,]+) (?:bytes|B)/);
  assert.ok(transferred, result.stdout);
  assert.equal(Number(transferred[1].replaceAll(',', '')), 8, result.stdout);
  assert.notEqual((await stat(path.join(root, 'live/unchanged.bin'))).ino, (await stat(path.join(root, 'stage/unchanged.bin'))).ino);
  await writeFile(path.join(root, 'stage/unchanged.bin'), 'stage-only edit');
  assert.deepEqual(await readFile(path.join(root, 'live/unchanged.bin')), largeAsset);
});

test('上传命令失败时保留失败状态，不继续上传发布脚本或报告成功', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'xwtest-upload-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, 'dist'));
  await mkdir(path.join(root, 'bin'));
  await writeFile(path.join(root, 'dist/deploy-version.txt'), revision);
  await writeFile(path.join(root, 'SHA256SUMS'), 'manifest');
  await writeFile(path.join(root, 'bin/rsync'), '#!/usr/bin/env bash\necho called >> "$RUNNER_TEMP/calls"\nexit 23\n');
  await chmod(path.join(root, 'bin/rsync'), 0o755);
  const result = spawnSync('bash', [path.resolve('scripts/deploy/upload-server.sh')], {
    cwd: root, encoding: 'utf8', timeout: 5000,
    env: { ...process.env, PATH: `${root}/bin:${process.env.PATH}`, RUNNER_TEMP: root,
      XWTEST_SSH_CONFIG: `${root}/config`, REMOTE_DIR: '/home/app/xwtest-deploy/123-1',
      GITHUB_STEP_SUMMARY: `${root}/summary` },
  });
  assert.equal(result.status, 23, result.stderr);
  assert.equal(await readFile(path.join(root, 'calls'), 'utf8'), 'called\n');
  assert.doesNotMatch(result.stdout, /upload completed/);
  await assert.rejects(access(path.join(root, 'summary')));
});

'use strict';
// Deployment checks: the Compose configuration Docker actually renders, and
// scripts/pin-image.sh against a stub `docker`. No registry is contacted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const test = require('node:test');

const root = path.join(__dirname, '..');

function hasCompose() {
  try {
    execFileSync('docker', ['compose', 'version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}
const skipCompose = hasCompose() ? false : 'docker compose is not installed';

// Render docker-compose.yml with only the given variables, ignoring the
// developer's own .env and shell environment.
function renderService(vars = {}, files = ['docker-compose.yml']) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lunatv-compose-'));
  const envFile = path.join(tmp, 'empty.env');
  fs.writeFileSync(envFile, '');
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, HDHOMERUN_HOST: '192.0.2.10', ...vars };
  if (process.env.DOCKER_CONFIG) env.DOCKER_CONFIG = process.env.DOCKER_CONFIG;
  try {
    const out = execFileSync(
      'docker',
      ['compose', '--env-file', envFile, ...files.flatMap((f) => ['-f', path.join(root, f)]), 'config', '--format', 'json'],
      { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    return JSON.parse(out).services['hdhomerun-web'];
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('Compose publishes the web port on loopback only by default', { skip: skipCompose }, () => {
  const { ports } = renderService();
  assert.equal(ports.length, 1);
  assert.equal(ports[0].host_ip, '127.0.0.1');
  assert.equal(ports[0].published, '8080');
  assert.equal(ports[0].target, 8080);
});

test('LUNATV_BIND_ADDRESS publishes the web port on a chosen interface', { skip: skipCompose }, () => {
  const { ports } = renderService({ LUNATV_BIND_ADDRESS: '192.168.1.50' });
  assert.equal(ports[0].host_ip, '192.168.1.50');
  assert.equal(ports[0].published, '8080');
});

const PINNED_IMAGE = /^ghcr\.io\/joescars\/lunatv:sha-[0-9a-f]{40}@sha256:[0-9a-f]{64}$/;

test('Compose runs an immutable, digest-pinned published image', { skip: skipCompose }, () => {
  const service = renderService();
  assert.match(service.image, PINNED_IMAGE);
  assert.notEqual(service.pull_policy, 'always');
});

const pinScript = path.join(root, 'scripts', 'pin-image.sh');
const NEW_COMMIT = 'a'.repeat(40);
const NEW_DIGEST = `sha256:${'b'.repeat(64)}`;

// Run pin-image.sh on a scratch copy of docker-compose.yml with a stub
// `docker` that answers `buildx imagetools inspect` with `digestOutput`.
function runPin(args, digestOutput = NEW_DIGEST) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lunatv-pin-'));
  const compose = path.join(tmp, 'docker-compose.yml');
  fs.copyFileSync(path.join(root, 'docker-compose.yml'), compose);
  const log = path.join(tmp, 'docker.log');
  fs.writeFileSync(
    path.join(tmp, 'docker'),
    `#!/bin/sh\necho "$@" >> '${log}'\nprintf '%s\\n' '${digestOutput}'\n`,
    { mode: 0o755 },
  );
  const before = fs.readFileSync(compose, 'utf8');
  let status = 0;
  let stderr = '';
  try {
    execFileSync('bash', [pinScript, ...args, compose], {
      env: { PATH: `${tmp}:${process.env.PATH}` },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    status = err.status;
    stderr = err.stderr;
  }
  const result = {
    status,
    stderr,
    before,
    after: fs.readFileSync(compose, 'utf8'),
    dockerCalls: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '',
  };
  fs.rmSync(tmp, { recursive: true, force: true });
  return result;
}

test('pin-image.sh pins Compose to the digest of a commit build', () => {
  const { status, after, dockerCalls } = runPin([NEW_COMMIT]);
  assert.equal(status, 0);
  assert.match(dockerCalls, new RegExp(`imagetools inspect ghcr\\.io/joescars/lunatv:sha-${NEW_COMMIT}`));
  const images = after.match(/^\s*image: .*$/gm);
  assert.deepEqual(images, [`    image: ghcr.io/joescars/lunatv:sha-${NEW_COMMIT}@${NEW_DIGEST}`]);
});

test('pin-image.sh refuses a mutable ref or unresolvable digest and leaves Compose untouched', () => {
  for (const [args, digest, why] of [
    [['latest'], NEW_DIGEST, 'tag instead of commit'],
    [['f7c10a3'], NEW_DIGEST, 'short commit'],
    [[NEW_COMMIT], 'ERROR: not found', 'registry miss'],
  ]) {
    const { status, before, after } = runPin(args, digest);
    assert.notEqual(status, 0, why);
    assert.equal(after, before, why);
  }
});

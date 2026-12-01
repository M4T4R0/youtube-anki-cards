'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { ServerProcess } = require('../lib/server');
const { resolvePaths } = require('../lib/paths');
const { checkAnkiConnect } = require('../lib/anki');
const ytdlp = require('../lib/ytdlp');

const REPO = path.resolve(__dirname, '..', '..');
const PY = process.env.YTA_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'yta-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(100); } return false; };

function makeServer(port, extra = {}) {
  const dir = tmp();
  return new ServerProcess({
    command: PY, args: [path.join(REPO, 'anki_server.py')], cwd: REPO, port,
    env: { YTA_CACHE: path.join(dir, 'cache'), YTA_VERSION: 'teste' },
    logFile: path.join(dir, 'logs', 's.log'), restartDelayMs: 200, ...extra,
  });
}

test('inicia o servidor, responde e para', async () => {
  const s = makeServer(18766);
  await s.start();
  assert.ok(await until(() => s.ping()), 'servidor não respondeu');
  const j = await (await fetch('http://127.0.0.1:18766/')).json();
  assert.strictEqual(j.version, 'teste');
  assert.ok(s.running);
  await s.stop();
  assert.ok(!(await s.ping()), 'ainda responde depois de parar');
});

test('reinicia sozinho quando o processo é morto', async () => {
  const s = makeServer(18767);
  await s.start();
  assert.ok(await until(() => s.ping()));
  const pid = s.child.pid;
  process.kill(pid, 'SIGKILL');
  assert.ok(await until(() => s.child && s.child.pid !== pid && s.ping(), 10000), 'não reiniciou');
  await s.stop();
});

test('reaproveita um servidor que já está rodando (não sobe outro)', async () => {
  const a = makeServer(18768);
  await a.start();
  assert.ok(await until(() => a.ping()));
  const b = makeServer(18768);
  await b.start();
  assert.strictEqual(b.external, true);
  assert.strictEqual(b.child, null);
  await a.stop(); await b.stop();
});

test('desiste depois de falhas seguidas e guarda o motivo', async () => {
  const s = new ServerProcess({ command: path.join(os.tmpdir(), 'nao-existe-xyz'), port: 18769, restartDelayMs: 30 });
  await s.start();
  assert.ok(await until(() => s.failed, 5000), 'deveria ter desistido');
  assert.match(s.lastError, /não consegui iniciar|encerrou/);
  await s.stop();
});

test('caminhos: empacotado x desenvolvimento', () => {
  const dev = resolvePaths({ isPackaged: false, resourcesPath: '/x', userData: '/u', appDir: path.join(REPO, 'app') });
  assert.strictEqual(dev.server.args[0], path.join(REPO, 'anki_server.py'));
  assert.strictEqual(dev.userscript, path.join(REPO, 'youtube_anki.user.js'));
  const pk = resolvePaths({ isPackaged: true, resourcesPath: '/opt/app/resources', userData: '/u', appDir: '/opt/app/resources/app' });
  assert.ok(pk.server.command.includes(path.join('server', 'anki_server', 'anki_server')));
  assert.deepStrictEqual(pk.server.args, []);
  assert.ok(pk.ytdlp.startsWith(path.join('/u', 'bin')));
});

test('AnkiConnect: detecta ligado e desligado', async () => {
  const srv = http.createServer((req, res) => { res.end(JSON.stringify({ result: 6, error: null })); });
  await new Promise((r) => srv.listen(18770, '127.0.0.1', r));
  assert.deepStrictEqual(await checkAnkiConnect('http://127.0.0.1:18770'), { ok: true, version: 6 });
  await new Promise((r) => srv.close(r));
  assert.strictEqual((await checkAnkiConnect('http://127.0.0.1:18770', 500)).ok, false);
});

test('yt-dlp: copia o binário embutido para a pasta do usuário e refaz ao atualizar o app', () => {
  const d = tmp();
  const bundled = path.join(d, 'bundled'); const target = path.join(d, 'u', 'bin', 'yt-dlp');
  fs.writeFileSync(bundled, 'v1');
  assert.ok(ytdlp.ensureBinary({ bundled, target, refresh: true }) || true);
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'v1');
  fs.writeFileSync(bundled, 'v2');
  ytdlp.ensureBinary({ bundled, target, refresh: false });
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'v1'); // não sobrescreve sem motivo (pode ter sido atualizado)
  ytdlp.ensureBinary({ bundled, target, refresh: true });
  assert.strictEqual(fs.readFileSync(target, 'utf8'), 'v2');
});

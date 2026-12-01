'use strict';
/**
 * Junta tudo que o instalador precisa levar dentro, para o usuário não instalar NADA:
 *   resources/bin/yt-dlp   (executável oficial do yt-dlp, já com o yt-dlp-ejs)
 *   resources/bin/deno     (interpretador de JavaScript que o yt-dlp exige para o YouTube)
 *   resources/bin/ffmpeg   (vem do pacote npm "ffmpeg-static")
 *   resources/userscript/  (cópia do youtube_anki.user.js da raiz do repositório)
 * O servidor Python empacotado (PyInstaller) deve estar em resources/server/ — o workflow faz isso antes.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const BIN = path.join(ROOT, 'resources', 'bin');
const win = process.platform === 'win32';
const exe = (n) => (win ? n + '.exe' : n);
const arm = process.arch === 'arm64';

const YTDLP_ASSET = win ? 'yt-dlp.exe'
  : process.platform === 'darwin' ? 'yt-dlp_macos'
  : arm ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
const DENO_ASSET = win ? 'deno-x86_64-pc-windows-msvc.zip'
  : process.platform === 'darwin' ? (arm ? 'deno-aarch64-apple-darwin.zip' : 'deno-x86_64-apple-darwin.zip')
  : (arm ? 'deno-aarch64-unknown-linux-gnu.zip' : 'deno-x86_64-unknown-linux-gnu.zip');

async function download(url, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { redirect: 'follow' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return Buffer.from(await r.arrayBuffer());
    } catch (e) {
      console.warn(`  falhou (${e.message}), tentativa ${i}/${tries}`);
      if (i === tries) throw new Error(`não consegui baixar ${url}`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }
}

function check(file, args) {
  const out = execFileSync(file, args, { encoding: 'utf8', timeout: 30000 }).split(/\r?\n/)[0];
  console.log(`  ok: ${path.basename(file)} -> ${out}`);
}

(async () => {
  fs.rmSync(BIN, { recursive: true, force: true });
  fs.mkdirSync(BIN, { recursive: true });

  console.log('yt-dlp…');
  const ytdlp = path.join(BIN, exe('yt-dlp'));
  fs.writeFileSync(ytdlp, await download(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${YTDLP_ASSET}`));
  if (!win) fs.chmodSync(ytdlp, 0o755);

  console.log('deno…');
  const AdmZip = require('adm-zip');
  const zip = new AdmZip(await download(`https://github.com/denoland/deno/releases/latest/download/${DENO_ASSET}`));
  zip.extractEntryTo(exe('deno'), BIN, false, true);
  if (!win) fs.chmodSync(path.join(BIN, 'deno'), 0o755);

  console.log('ffmpeg…');
  const ffsrc = require('ffmpeg-static');
  if (!ffsrc || !fs.existsSync(ffsrc)) throw new Error('ffmpeg-static não trouxe o binário (rode "npm install" com internet)');
  const ffdst = path.join(BIN, exe('ffmpeg'));
  fs.copyFileSync(ffsrc, ffdst);
  if (!win) fs.chmodSync(ffdst, 0o755);

  console.log('userscript…');
  const us = path.join(ROOT, 'resources', 'userscript');
  fs.mkdirSync(us, { recursive: true });
  fs.copyFileSync(path.join(ROOT, '..', 'youtube_anki.user.js'), path.join(us, 'youtube_anki.user.js'));

  console.log('conferindo se cada programa roda neste sistema…');
  check(ytdlp, ['--version']);
  check(path.join(BIN, exe('deno')), ['--version']);
  check(ffdst, ['-version']);

  const server = path.join(ROOT, 'resources', 'server', 'anki_server', exe('anki_server'));
  if (!fs.existsSync(server)) {
    throw new Error('Falta o servidor empacotado em ' + server + '. Rode o PyInstaller antes (veja o README).');
  }
  console.log('Tudo pronto em resources/.');
})().catch((e) => { console.error('ERRO:', e.message); process.exit(1); });

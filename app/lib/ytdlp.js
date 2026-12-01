'use strict';
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

function run(bin, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, windowsHide: true }, (err, stdout, stderr) => {
      if (err) { err.stdout = stdout; err.stderr = stderr; reject(err); } else resolve({ stdout, stderr });
    });
  });
}

async function getVersion(bin) {
  try {
    const { stdout } = await run(bin, ['--version'], 15000);
    return stdout.trim() || null;
  } catch (e) {
    return null;
  }
}

/**
 * O YouTube muda toda hora e versões velhas do yt-dlp param de funcionar. Por isso o app usa uma
 * CÓPIA do yt-dlp na pasta do usuário (gravável), que ele mesmo atualiza ("yt-dlp -U").
 * A cópia é refeita quando o app é atualizado (garante que nunca fica pior que a embutida).
 */
function ensureBinary({ bundled, target, refresh }) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (!bundled) return fs.existsSync(target);
  if (refresh || !fs.existsSync(target)) {
    fs.copyFileSync(bundled, target);
    if (process.platform !== 'win32') fs.chmodSync(target, 0o755);
  }
  return true;
}

async function update(bin) {
  const { stdout, stderr } = await run(bin, ['-U'], 180000);
  const out = `${stdout}\n${stderr}`.trim();
  if (/up to date|latest version/i.test(out)) return { changed: false, message: 'Já está na versão mais recente.' };
  if (/updated/i.test(out)) return { changed: true, message: 'Atualizado.' };
  return { changed: false, message: out.split(/\r?\n/).pop() || 'Concluído.' };
}

module.exports = { getVersion, ensureBinary, update };

'use strict';
const path = require('path');
const fs = require('fs');

const exe = (name) => (process.platform === 'win32' ? name + '.exe' : name);

/**
 * Descobre onde está cada coisa. Não depende do Electron (recebe tudo por parâmetro),
 * para poder ser testado com "node --test".
 *
 *  - empacotado: tudo vem de <resources>/ (server/, bin/, userscript/), instalado pelo instalador
 *  - desenvolvimento ("npm start"): usa o Python do seu computador e a pasta app/resources
 */
function resolvePaths({ isPackaged, resourcesPath, userData, appDir }) {
  const repoRoot = path.resolve(appDir, '..');
  const res = isPackaged ? resourcesPath : path.join(appDir, 'resources');

  let server;
  if (isPackaged) {
    const bundled = path.join(res, 'server', 'anki_server', exe('anki_server'));
    server = { command: bundled, args: [], cwd: path.dirname(bundled) };
  } else {
    const python = process.env.YTA_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    server = { command: python, args: [path.join(repoRoot, 'anki_server.py')], cwd: repoRoot };
  }

  const bundledBin = (name) => {
    const p = path.join(res, 'bin', exe(name));
    return fs.existsSync(p) ? p : null;
  };

  return {
    userData,
    cacheDir: path.join(userData, 'cache'),
    binDir: path.join(userData, 'bin'),
    logsDir: path.join(userData, 'logs'),
    logFile: path.join(userData, 'logs', 'servidor.log'),
    configFile: path.join(userData, 'config.json'),
    stateFile: path.join(userData, 'state.json'),
    server,
    ffmpeg: bundledBin('ffmpeg'),
    deno: bundledBin('deno'),
    ytdlpBundled: bundledBin('yt-dlp'),
    ytdlp: path.join(userData, 'bin', exe('yt-dlp')), // cópia gravável, que se atualiza sozinha
    userscript: isPackaged
      ? path.join(res, 'userscript', 'youtube_anki.user.js')
      : path.join(repoRoot, 'youtube_anki.user.js'),
  };
}

module.exports = { resolvePaths, exe };

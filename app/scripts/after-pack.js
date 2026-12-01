'use strict';
/**
 * macOS: sem assinatura nenhuma, o Mac com chip Apple (M1+) se recusa a abrir o app.
 * Aqui assinamos de forma "ad-hoc" (gratuita, sem conta de desenvolvedor): o app abre, mas o macOS
 * ainda mostra o aviso de "desenvolvedor não identificado" na primeira vez (veja o README).
 * Primeiro cada executável solto (servidor, yt-dlp, deno, ffmpeg), depois o app inteiro.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const MAGIC = new Set(['feedface', 'feedfacf', 'cafebabe', 'cefaedfe', 'cffaedfe', 'bebafeca']);

function isMachO(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, 0);
    fs.closeSync(fd);
    return MAGIC.has(b.toString('hex'));
  } catch (e) { return false; }
}

function* walk(dir) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) yield* walk(p);
    else if (st.isFile()) yield p;
  }
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
  const resources = path.join(app, 'Contents', 'Resources');
  let n = 0;
  for (const sub of ['server', 'bin']) {
    const dir = path.join(resources, sub);
    if (!fs.existsSync(dir)) continue;
    for (const f of walk(dir)) {
      if (isMachO(f)) { execFileSync('codesign', ['--force', '--sign', '-', f]); n++; }
    }
  }
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', app]);
  console.log(`  • assinatura ad-hoc: ${n} executáveis + o app (${path.basename(app)})`);
};

'use strict';
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(2).replace('.', ',') + ' s';
const mb = (b) => (b / 1048576).toFixed(b > 10485760 ? 0 : 1).replace('.', ',') + ' MB';
let busy = false; // evita sobrescrever o que o usuário está mexendo

function dot(id, cls) { $(id).className = 'dot ' + cls; }

function render(s) {
  // 1. Anki
  const ankiOk = s.anki.ok;
  dot('d-anki', ankiOk ? 'ok' : 'bad');
  $('t-anki').textContent = ankiOk ? 'Anki aberto e conectado.' : 'Não consegui falar com o Anki.';
  $('help-anki').classList.toggle('hidden', ankiOk);

  // 2. servidor
  const srvOk = s.server.running && !s.server.failed;
  dot('d-server', srvOk ? 'ok' : (s.server.failed ? 'bad' : 'warn'));
  $('t-server').textContent = srvOk
    ? (s.server.external ? 'Funcionando (usando um servidor que já estava aberto).' : 'Funcionando automaticamente.')
    : (s.server.failed ? 'Não consegui iniciar: ' + (s.server.error || 'erro desconhecido') : 'Iniciando…');
  $('b-server').classList.toggle('hidden', srvOk);

  // 3. navegador
  $('store-box').classList.toggle('hidden', !s.chromeStoreUrl);

  const all = ankiOk && srvOk;
  $('overall').textContent = all ? 'Tudo pronto' : 'Falta algo';
  $('overall').className = 'pill ' + (all ? 'ok' : 'bad');

  // ajustes
  if (!busy) {
    $('start').value = s.config.start_offset; $('v-start').textContent = fmt(+s.config.start_offset);
    $('end').value = s.config.end_offset; $('v-end').textContent = fmt(+s.config.end_offset);
    $('snap').checked = !!s.config.snap_start_forward;
    $('cookies').value = s.config.cookies_browser || '';
  }
  $('l-autostart').classList.toggle('hidden', s.autostart === null);
  if (s.autostart !== null) $('autostart').checked = s.autostart;
  $('ytdlp-info').textContent = 'yt-dlp: ' + (s.ytdlp.version || 'não encontrado') + (s.ytdlp.message ? ' — ' + s.ytdlp.message : '');
  $('btn-update').disabled = s.ytdlp.updating;
  $('cache-size').textContent = mb(s.cacheBytes);
  $('version').textContent = 'v' + s.appVersion;
}

async function refresh() {
  try { render(await window.api.status()); } catch (e) { /* janela fechando */ }
}

// ---- ações
document.querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', () => {
  window.api.copy(b.dataset.copy); const t = b.textContent; b.textContent = 'Copiado ✓'; setTimeout(() => (b.textContent = t), 1500);
}));
document.querySelectorAll('[data-link]').forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); window.api.link(el.dataset.link); }));
$('btn-logs').addEventListener('click', () => window.api.openLogs());
$('btn-store').addEventListener('click', () => window.api.chromeStore());
$('btn-userscript').addEventListener('click', async () => {
  const r = await window.api.installUserscript();
  $('msg-userscript').textContent = r.ok
    ? 'Abri o navegador. Na página do Tampermonkey, clique em "Instalar".'
    : r.message;
});
$('btn-update').addEventListener('click', async () => { $('btn-update').disabled = true; await window.api.updateYtdlp(); refresh(); });
$('btn-cache').addEventListener('click', async () => { const f = await window.api.clearCache(); $('cache-size').textContent = '0 MB (liberou ' + mb(f) + ')'; });

const save = (patch) => window.api.setConfig(patch);
$('start').addEventListener('input', () => { busy = true; $('v-start').textContent = fmt(+$('start').value); });
$('start').addEventListener('change', async () => { await save({ start_offset: +$('start').value }); busy = false; });
$('end').addEventListener('input', () => { busy = true; $('v-end').textContent = fmt(+$('end').value); });
$('end').addEventListener('change', async () => { await save({ end_offset: +$('end').value }); busy = false; });
$('snap').addEventListener('change', () => save({ snap_start_forward: $('snap').checked }));
$('cookies').addEventListener('change', () => save({ cookies_browser: $('cookies').value }));
$('autostart').addEventListener('change', () => window.api.setAutostart($('autostart').checked));

refresh();
setInterval(refresh, 3000);

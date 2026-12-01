'use strict';

/** Pergunta ao AnkiConnect (plugin do Anki, porta 8765) se ele está de pé. */
async function checkAnkiConnect(url = 'http://127.0.0.1:8765', timeoutMs = 1500) {
  try {
    const r = await fetch(url, {
      method: 'POST',
      body: JSON.stringify({ action: 'version', version: 6 }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const j = await r.json();
    if (j && typeof j.result === 'number') return { ok: true, version: j.result };
    return { ok: false, reason: 'resposta inesperada' };
  } catch (e) {
    return { ok: false, reason: 'sem conexão' };
  }
}

module.exports = { checkAnkiConnect };

// ==UserScript==
// @name         YouTube → Anki (Language Reactor)
// @namespace    m4t4r0.youtube.anki
// @version      1.2
// @description  Cria cartão do Anki (frase EN + tradução PT + áudio) a partir da legenda mostrada pelo Language Reactor
// @match        https://www.youtube.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      127.0.0.1
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  // ===================== CONFIGURAÇÃO =====================
  const SERVER = 'http://127.0.0.1:8766';
  const HOTKEY = 'c'; // Alt + C
  const DEFAULT_DECK = 'Inglês YouTube'; // baralho sugerido na primeira vez; depois lembra o último usado
  // Seletores do Language Reactor. Se ele mudar a página, ajuste só aqui.
  const SEL = {
    english: '#lln-subs .lln-subs-text',
    portuguese: '#lln-translations .translationText',
    video: 'video.html5-main-video',
  };
  // ========================================================

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const host = () => document.fullscreenElement || document.body;

  function readEnglish() {
    const el = document.querySelector(SEL.english);
    if (!el) return '';
    const clone = el.cloneNode(true);
    clone.querySelectorAll('.tt, .lln-star-and-menu-buttons').forEach((n) => n.remove());
    return clean(clone.textContent);
  }

  function readPortuguese() {
    const el = document.querySelector(SEL.portuguese);
    return el ? clean(el.textContent) : '';
  }

  function toast(text, ok = true) {
    const t = document.createElement('div');
    t.textContent = text;
    t.style.cssText =
      'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:2147483647;' +
      'padding:10px 16px;border-radius:8px;font:14px Roboto,Arial,sans-serif;color:#fff;' +
      'box-shadow:0 4px 14px rgba(0,0,0,.5);max-width:80vw;' +
      `background:${ok ? '#1f7a3d' : '#a32727'}`;
    host().appendChild(t);
    setTimeout(() => t.remove(), ok ? 3000 : 7000);
  }

  // <api> (a extensão do Chrome troca só este trecho)
  function api(path, payload, onOk, onErr) {
    GM_xmlhttpRequest({
      method: 'POST',
      url: SERVER + path,
      headers: { 'Content-Type': 'application/json', 'X-Anki-Client': '1' },
      data: JSON.stringify(payload),
      timeout: 180000, // a primeira vez de cada vídeo baixa o áudio
      onload: (r) => {
        let j;
        try { j = JSON.parse(r.responseText); } catch (e) { return onErr('Resposta inesperada do servidor.'); }
        onOk(j);
      },
      onerror: () => onErr('Servidor offline. Rode: python anki_server.py'),
      ontimeout: () => onErr('Tempo esgotado esperando o servidor.'),
    });
  }
  // </api>

  function send(payload) {
    toast('Criando cartão…');
    api('/card', payload, (j) => toast(j.message, j.ok), (msg) => toast(msg, false));
  }

  function b64ToUrl(b64) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([arr], { type: 'audio/mpeg' }));
  }

  let panelOpen = false;

  function openPanel() {
    if (panelOpen) return;
    const video = document.querySelector(SEL.video);
    const videoId = new URLSearchParams(location.search).get('v');
    if (!video || !videoId) return toast('Abra um vídeo do YouTube primeiro.', false);

    const english = readEnglish();
    if (!english) return toast('Não achei a legenda do Language Reactor na tela.', false);

    const time = video.currentTime;
    const wasPlaying = !video.paused;
    video.pause();
    panelOpen = true;

    const box = document.createElement('div');
    box.style.cssText =
      'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:2147483647;' +
      'width:min(560px,90vw);padding:16px;border-radius:12px;background:#1e1e1e;color:#eee;' +
      'max-height:92vh;overflow:auto;font:14px Roboto,Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.7)';
    const area = 'width:100%;box-sizing:border-box;margin:4px 0 12px;padding:8px;border-radius:6px;' +
      'border:1px solid #555;background:#111;color:#fff;font:15px Roboto,Arial,sans-serif;resize:vertical';
    const btn = 'padding:8px 16px;border:0;border-radius:6px;cursor:pointer;font-size:14px;';
    const nb = 'padding:3px 7px;border:0;border-radius:5px;cursor:pointer;font-size:12px;background:#444;color:#fff;';
    const fmt = (d) => (d < 0 ? '−' : '+') + Math.abs(d);
    const btns = (k, list) => list.map((d) => '<button data-k="' + k + '" data-d="' + d + '" style="' + nb + '">' + fmt(d) + '</button>').join(' ');
    const nudge = (k) =>
      btns(k, [-0.5, -0.1, -0.05]) +
      ' <b id="ya-' + k + '" style="display:inline-block;min-width:52px;text-align:center">–</b> ' +
      btns(k, [0.05, 0.1, 0.5]);
    box.innerHTML =
      '<label>Frente (inglês)</label><textarea id="ya-en" rows="2" style="' + area + '"></textarea>' +
      '<label>Verso (português)</label><textarea id="ya-pt" rows="2" style="' + area + '"></textarea>' +
      '<label>Baralho</label><input id="ya-deck" type="text" style="' + area + '">' +
      '<div style="margin:0 0 12px;padding:10px;border:1px solid #444;border-radius:8px;background:#161616">' +
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
      '<button id="ya-play" style="' + btn + 'background:#1f7a3d;color:#fff">▶ Ouvir</button>' +
      '<span id="ya-st" style="font-size:12px;opacity:.8"></span></div>' +
      '<div style="display:flex;gap:18px;flex-wrap:wrap;margin-top:10px;align-items:center;font-size:13px">' +
      '<span>Início ' + nudge('start') + '</span><span>Fim ' + nudge('end') + '</span>' +
      '<span>Mover tudo ' + btns('both', [-0.5, -0.1, -0.05, 0.05, 0.1, 0.5]) + '</span>' +
      '<span id="ya-len" style="opacity:.7"></span></div></div>' +
      '<div style="display:flex;gap:8px;justify-content:flex-end;align-items:center">' +
      '<span style="margin-right:auto;opacity:.6;font-size:12px">Ctrl+Enter salva · Esc cancela</span>' +
      '<button id="ya-cancel" style="' + btn + 'background:#444;color:#fff">Cancelar</button>' +
      '<button id="ya-save" style="' + btn + 'background:#2d8cff;color:#fff">Criar cartão</button></div>';
    host().appendChild(box);

    const en = box.querySelector('#ya-en');
    const pt = box.querySelector('#ya-pt');
    const deckInput = box.querySelector('#ya-deck');
    en.value = english;
    deckInput.value = GM_getValue('deck', DEFAULT_DECK);
    pt.value = readPortuguese();
    pt.focus();

    // ---------- prévia do áudio ----------
    const st = { start: null, end: null, token: 0, url: null, timer: null, closed: false };
    const audioEl = new Audio();
    const setStatus = (m) => { box.querySelector('#ya-st').textContent = m; };
    const showBounds = () => {
      box.querySelector('#ya-start').textContent = st.start.toFixed(2) + 's';
      box.querySelector('#ya-end').textContent = st.end.toFixed(2) + 's';
      box.querySelector('#ya-len').textContent = '(' + (st.end - st.start).toFixed(2) + 's de áudio)';
    };
    const requestPreview = (manual) => {
      const my = ++st.token;
      setStatus(manual ? 'Atualizando…' : 'Carregando prévia… (na 1ª vez de cada vídeo baixa o áudio, pode levar até 1 min)');
      const payload = { video_id: videoId, english: clean(en.value), time };
      if (manual) { payload.start = st.start; payload.end = st.end; }
      api('/preview', payload, (j) => {
        if (my !== st.token || st.closed) return; // resposta velha ou painel já fechado
        if (!j || !j.ok) return setStatus('Prévia indisponível: ' + ((j && j.message) || 'erro') + ' (o cartão ainda pode ser criado)');
        st.start = j.start; st.end = j.end; showBounds();
        if (st.url) URL.revokeObjectURL(st.url);
        st.url = b64ToUrl(j.audio);
        audioEl.src = st.url;
        audioEl.play().catch(() => {});
        setStatus(j.message || 'Pronto. Ajuste o início/fim se precisar; o botão ▶ toca de novo.');
      }, (msg) => { if (my === st.token && !st.closed) setStatus('Prévia indisponível: ' + msg); });
    };
    box.querySelector('#ya-play').onclick = () => {
      if (!audioEl.src) return;
      audioEl.currentTime = 0;
      audioEl.play().catch(() => {});
    };
    box.querySelectorAll('button[data-k]').forEach((bt) => {
      bt.onclick = () => {
        if (st.start === null) return; // prévia ainda não chegou
        const k = bt.dataset.k;
        const d = parseFloat(bt.dataset.d);
        if (k === 'both') {
          const dd = Math.max(d, -st.start); // não deixa o início ficar negativo
          st.start += dd; st.end += dd;
        } else {
          st[k] = Math.max(0, st[k] + d);
          if (st.end < st.start + 0.3) { if (k === 'start') st.start = st.end - 0.3; else st.end = st.start + 0.3; }
        }
        showBounds();
        clearTimeout(st.timer);
        st.timer = setTimeout(() => requestPreview(true), 300); // junta vários cliques seguidos
      };
    });
    requestPreview(false);

    const close = (resume) => {
      st.closed = true;
      clearTimeout(st.timer);
      audioEl.pause();
      if (st.url) URL.revokeObjectURL(st.url);
      box.remove();
      panelOpen = false;
      if (resume && wasPlaying) video.play();
    };
    const save = () => {
      const deck = clean(deckInput.value) || DEFAULT_DECK;
      GM_setValue('deck', deck);
      const payload = { video_id: videoId, english: clean(en.value), portuguese: clean(pt.value), deck, time };
      if (st.start !== null) { payload.start = st.start; payload.end = st.end; } // exatamente o que você ouviu
      close(true);
      send(payload);
    };

    // impede que as teclas digitadas disparem atalhos do YouTube / Language Reactor
    ['keydown', 'keyup', 'keypress'].forEach((ev) =>
      box.addEventListener(ev, (e) => e.stopPropagation())
    );
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') close(true);
      else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
    });
    box.querySelector('#ya-save').onclick = save;
    box.querySelector('#ya-cancel').onclick = () => close(true);
  }

  // atalhos: Alt + C, F2 ou F8
  window.addEventListener(
    'keydown',
    (e) => {
      const isAltC = e.altKey && !e.ctrlKey && !e.shiftKey && (e.code === 'KeyC' || (e.key || '').toLowerCase() === HOTKEY);
      const isFKey = !e.altKey && !e.ctrlKey && !e.shiftKey && (e.key === 'F2' || e.key === 'F8');
      if (isAltC || isFKey) {
        e.preventDefault();
        openPanel();
      }
    },
    true
  );

  // botão flutuante
  const b = document.createElement('button');
  b.textContent = '＋ Anki';
  b.title = 'Criar cartão com a legenda atual (Alt+C)';
  b.style.cssText =
    'position:fixed;right:16px;bottom:16px;z-index:2147483646;padding:8px 14px;border:0;' +
    'border-radius:20px;background:#2d8cff;color:#fff;font:600 13px Roboto,Arial,sans-serif;' +
    'cursor:pointer;opacity:.85;box-shadow:0 2px 8px rgba(0,0,0,.5)';
  b.onclick = openPanel;
  document.body.appendChild(b);
})();

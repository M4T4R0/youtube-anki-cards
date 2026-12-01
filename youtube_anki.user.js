// ==UserScript==
// @name         YouTube → Anki (Language Reactor)
// @namespace    m4t4r0.youtube.anki
// @version      1.0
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
  const SERVER = 'http://127.0.0.1:8766/card';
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

  function send(payload) {
    toast('Criando cartão…');
    GM_xmlhttpRequest({
      method: 'POST',
      url: SERVER,
      headers: { 'Content-Type': 'application/json', 'X-Anki-Client': '1' },
      data: JSON.stringify(payload),
      timeout: 180000, // o primeiro cartão de cada vídeo baixa o áudio
      onload: (r) => {
        try {
          const j = JSON.parse(r.responseText);
          toast(j.message, j.ok);
        } catch (e) {
          toast('Resposta inesperada do servidor.', false);
        }
      },
      onerror: () => toast('Servidor offline. Rode: python anki_server.py', false),
      ontimeout: () => toast('Tempo esgotado ao criar o cartão.', false),
    });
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
      'font:14px Roboto,Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.7)';
    const area = 'width:100%;box-sizing:border-box;margin:4px 0 12px;padding:8px;border-radius:6px;' +
      'border:1px solid #555;background:#111;color:#fff;font:15px Roboto,Arial,sans-serif;resize:vertical';
    const btn = 'padding:8px 16px;border:0;border-radius:6px;cursor:pointer;font-size:14px;';
    box.innerHTML =
      '<label>Frente (inglês)</label><textarea id="ya-en" rows="2" style="' + area + '"></textarea>' +
      '<label>Verso (português)</label><textarea id="ya-pt" rows="2" style="' + area + '"></textarea>' +
      '<label>Baralho</label><input id="ya-deck" type="text" style="' + area + '">' +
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

    const close = (resume) => {
      box.remove();
      panelOpen = false;
      if (resume && wasPlaying) video.play();
    };
    const save = () => {
      const deck = clean(deckInput.value) || DEFAULT_DECK;
      GM_setValue('deck', deck);
      const payload = { video_id: videoId, english: clean(en.value), portuguese: clean(pt.value), deck, time };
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

  // atalho Alt + C
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.altKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === HOTKEY) {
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

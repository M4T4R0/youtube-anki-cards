'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// A janela só pode chamar estas funções (nada de acesso livre ao sistema).
contextBridge.exposeInMainWorld('api', {
  status: () => ipcRenderer.invoke('status'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  setAutostart: (on) => ipcRenderer.invoke('autostart:set', on),
  copy: (text) => ipcRenderer.invoke('copy', text),
  link: (key) => ipcRenderer.invoke('link', key),
  chromeStore: () => ipcRenderer.invoke('chrome-store'),
  openLogs: () => ipcRenderer.invoke('logs:open'),
  updateYtdlp: () => ipcRenderer.invoke('ytdlp:update'),
  clearCache: () => ipcRenderer.invoke('cache:clear'),
  installUserscript: () => ipcRenderer.invoke('userscript:install'),
});

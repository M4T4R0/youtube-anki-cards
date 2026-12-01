'use strict';
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');

const MAX_LINES = 300;

/**
 * Liga o anki_server (Python empacotado) e o mantém de pé:
 *  - se já existe um servidor respondendo na porta (ex.: você rodando "python anki_server.py"), reaproveita;
 *  - se ele cair, reinicia (no máximo 5 vezes por minuto, para não ficar em loop);
 *  - guarda as últimas linhas da saída e grava tudo num arquivo de registro.
 */
class ServerProcess extends EventEmitter {
  constructor({ command, args = [], cwd, env = {}, port = 8766, logFile = null, restartDelayMs = 1500 }) {
    super();
    Object.assign(this, { command, args, cwd, env, port, logFile, restartDelayMs });
    this.child = null;
    this.external = false;
    this.stopping = false;
    this.failed = false;
    this.lastError = null;
    this.lines = [];
    this.restarts = [];
    this.logStream = null;
    if (logFile) {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      try {
        if (fs.statSync(logFile).size > 1024 * 1024) fs.writeFileSync(logFile, '');
      } catch (e) { /* ainda não existe */ }
      this.logStream = fs.createWriteStream(logFile, { flags: 'a' });
    }
  }

  async ping(timeoutMs = 1500) {
    try {
      const r = await fetch(`http://127.0.0.1:${this.port}/`, { signal: AbortSignal.timeout(timeoutMs) });
      const j = await r.json();
      return !!(j && j.ok);
    } catch (e) {
      return false;
    }
  }

  async start() {
    this.stopping = false;
    if (await this.ping()) {
      this.external = true;
      this._log(`[app] já existe um servidor na porta ${this.port}; usando ele.\n`);
      return;
    }
    this._spawn();
  }

  get running() {
    return this.external || (this.child !== null && this.child.exitCode === null && !this.child.killed);
  }

  _log(text) {
    if (this.logStream && !this.logStream.destroyed) this.logStream.write(text);
    for (const line of String(text).split(/\r?\n/)) {
      if (!line) continue;
      this.lines.push(line);
      if (this.lines.length > MAX_LINES) this.lines.shift();
    }
  }

  _spawn() {
    this.failed = false;
    this._log(`[app] iniciando: ${this.command} ${this.args.join(' ')}\n`);
    let child;
    try {
      child = spawn(this.command, this.args, {
        cwd: this.cwd,
        env: {
          ...process.env,
          PYTHONUNBUFFERED: '1',
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
          YTA_PORT: String(this.port),
          ...this.env,
        },
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (e) {
      return this._onFailure(e.message);
    }
    this.child = child;
    child.stdout.on('data', (d) => this._log(d.toString('utf8')));
    child.stderr.on('data', (d) => this._log(d.toString('utf8')));
    child.on('error', (e) => {
      if (this.child === child) this.child = null;
      this._onFailure(`não consegui iniciar o servidor: ${e.message}`);
    });
    child.on('exit', (code, signal) => {
      if (this.child === child) this.child = null;
      if (this.stopping) return;
      this._log(`[app] servidor encerrou (código ${code}, sinal ${signal}).\n`);
      this._onFailure(`o servidor encerrou sozinho (código ${code})`);
    });
    this.emit('state');
  }

  _onFailure(message) {
    this.lastError = message;
    const now = Date.now();
    this.restarts = this.restarts.filter((t) => now - t < 60000);
    if (this.restarts.length >= 5) {
      this.failed = true;
      this._log('[app] muitas falhas seguidas, desisti de reiniciar.\n');
      this.emit('state');
      return;
    }
    this.restarts.push(now);
    this.emit('state');
    setTimeout(() => { if (!this.stopping && !this.child) this._spawn(); }, this.restartDelayMs);
  }

  /** Para o servidor (síncrono: serve para o "sair" do app). */
  kill() {
    this.stopping = true;
    if (this.child) {
      try { this.child.kill(); } catch (e) { /* já morreu */ }
    }
  }

  async stop() {
    const child = this.child;
    this.kill();
    if (child && child.exitCode === null) {
      await new Promise((resolve) => {
        const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) { /* ok */ } resolve(); }, 3000);
        child.once('exit', () => { clearTimeout(t); resolve(); });
      });
    }
    if (this.logStream) this.logStream.end();
  }
}

module.exports = { ServerProcess };

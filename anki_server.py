#!/usr/bin/env python3
"""
Servidor local: recebe a frase (EN) + tradução (PT) + momento do vídeo vindos do
navegador, acha o trecho exato na legenda do YouTube, corta o áudio com o ffmpeg
e cria o cartão no Anki (via AnkiConnect).

Requisitos: Python 3, `pip install yt-dlp`, ffmpeg no PATH, Anki aberto com AnkiConnect.
Uso:        python anki_server.py
"""
import base64
import html
import importlib.util
import json
import re
import shutil
import subprocess
import sys
import threading
import urllib.error
import urllib.request
from difflib import SequenceMatcher
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

# ======================= CONFIGURAÇÃO =======================
PORT = 8766                         # porta deste servidor (o AnkiConnect usa 8765)
ANKI_URL = "http://127.0.0.1:8765"
DECK = "Inglês YouTube"             # baralho padrão (a janelinha do navegador pode trocar; é criado se não existir)
NOTE_MODEL = None                   # None = detecta "Basic"/"Básico". Ou escreva o nome exato.
LANG = "en"                         # idioma da legenda do vídeo
PAD_BEFORE = 0.25                   # segundos extras antes da frase
PAD_AFTER = 0.35                    # segundos extras depois da frase
COOKIES_BROWSER = None              # ex.: "chrome" ou "firefox", se o YouTube pedir login
CACHE = Path.home() / ".youtube_anki_cache"
# ============================================================

LOCK = threading.Lock()


# ---------------------------- utilitários ----------------------------
def run(cmd):
    try:
        p = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace")
    except FileNotFoundError:
        raise RuntimeError(f"Programa não encontrado: {cmd[0]}. Instale o ffmpeg e coloque no PATH.")
    if p.returncode != 0:
        lines = (p.stderr or p.stdout or "erro desconhecido").strip().splitlines()
        raise RuntimeError(lines[-1] if lines else "erro desconhecido")
    return p


def ytdlp():
    cmd = [sys.executable, "-m", "yt_dlp", "--no-playlist", "--quiet", "--no-warnings"]
    if COOKIES_BROWSER:
        cmd += ["--cookies-from-browser", COOKIES_BROWSER]
    return cmd


def anki(action, **params):
    payload = json.dumps({"action": action, "version": 6, "params": params}).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(ANKI_URL, payload), timeout=20) as r:
            res = json.loads(r.read())
    except urllib.error.URLError:
        raise RuntimeError("Não consegui falar com o Anki. Ele está aberto e com o AnkiConnect instalado?")
    if res.get("error"):
        raise RuntimeError(f"Anki: {res['error']}")
    return res["result"]


def words_of(text):
    """Quebra um texto em palavras minúsculas, sem pontuação."""
    ws = re.findall(r"[\w']+", text.lower().replace("’", "'"))
    return [w.strip("'") for w in ws if w.strip("'")]


# ---------------------------- legenda e tempos ----------------------------
def find_sub_file(vid):
    files = sorted(CACHE.glob(f"{vid}.{LANG}*.json3"), key=lambda p: (len(p.name), p.name))
    return files[0] if files else None


def fetch_captions(vid):
    f = find_sub_file(vid)
    if f:
        return f
    run(ytdlp() + [
        "--skip-download", "--write-subs", "--write-auto-subs",
        "--sub-langs", f"{LANG}.*", "--sub-format", "json3",
        "-o", str(CACHE / "%(id)s.%(ext)s"),
        f"https://www.youtube.com/watch?v={vid}",
    ])
    f = find_sub_file(vid)
    if not f:
        raise RuntimeError("Esse vídeo não tem legenda em inglês baixável.")
    return f


def load_tokens(path):
    """Lê o json3 do YouTube e devolve [palavra, início, fim] para cada palavra."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    toks = []
    for ev in data.get("events", []):
        segs = [s for s in ev.get("segs", []) if s.get("utf8", "").strip()]
        if not segs:
            continue
        start = ev["tStartMs"] / 1000
        end = start + ev.get("dDurationMs", 0) / 1000
        first = len(toks)
        if len(segs) > 1 and any("tOffsetMs" in s for s in segs):
            # legenda automática: cada palavra tem seu próprio tempo
            for s in segs:
                off = s.get("tOffsetMs", 0) / 1000
                for w in words_of(s["utf8"]):
                    toks.append([w, start + off, None])
        else:
            # legenda manual: distribui as palavras ao longo do trecho
            ws = words_of(" ".join(s["utf8"] for s in segs))
            for k, w in enumerate(ws):
                toks.append([w, start + (end - start) * k / len(ws), None])
        new = toks[first:]
        for a, b in zip(new, new[1:]):
            a[2] = b[1]
        if new:
            new[-1][2] = max(end, new[-1][1] + 0.3)
    return toks


def align(tokens, sentence, t):
    """Acha a frase na legenda, perto do instante t. Devolve (início, fim) ou None."""
    words = words_of(sentence)
    n = len(words)
    if n == 0 or not tokens:
        return None
    norms = [x[0] for x in tokens]
    min_block = 2 if n >= 4 else 1
    seen, best = set(), None
    for i, tok in enumerate(tokens):
        if abs(tok[1] - t) > 30:
            continue
        sm = SequenceMatcher(None, words, norms[i:i + n + 6], autojunk=False)
        blocks = [b for b in sm.get_matching_blocks() if b.size >= min_block]
        if not blocks:
            continue
        matched = sum(b.size for b in blocks)
        a, z = i + blocks[0].b, i + blocks[-1].b + blocks[-1].size - 1
        if (a, z) in seen:
            continue
        seen.add((a, z))
        dist = max(0, tokens[a][1] - t, t - tokens[z][2])
        key = (round(matched / n, 3), -dist)
        if best is None or key > best[0]:
            best = (key, a, z)
    if best is None or best[0][0] < 0.6:
        return None
    _, a, z = best
    return tokens[a][1], tokens[z][2]


def clip_bounds(vid, english, t):
    """Devolve (início, fim, aproximado)."""
    try:
        res = align(load_tokens(fetch_captions(vid)), english, t)
    except RuntimeError as e:
        print("  aviso:", e)
        res = None
    if res:
        start, end = res
        start = max(0.0, start - PAD_BEFORE)
        end = min(end + PAD_AFTER, start + 25)
        return start, max(end, start + 0.6), False
    # plano B: estima pela quantidade de palavras, terminando no instante do clique
    dur = len(words_of(english)) * 0.4 + 0.6
    return max(0.0, t - dur), t + 0.3, True


# ---------------------------- áudio ----------------------------
def fetch_audio(vid):
    def existing():
        fs = [p for p in CACHE.glob(f"{vid}.audio.*") if p.suffix not in (".part", ".ytdl")]
        return fs[0] if fs else None

    f = existing()
    if f:
        return f
    run(ytdlp() + ["-f", "bestaudio", "-o", str(CACHE / "%(id)s.audio.%(ext)s"),
                   f"https://www.youtube.com/watch?v={vid}"])
    f = existing()
    if not f:
        raise RuntimeError("Não consegui baixar o áudio do vídeo.")
    return f


def cut_audio(src, start, end, out):
    run(["ffmpeg", "-y", "-loglevel", "error", "-ss", f"{start:.3f}", "-i", str(src),
         "-t", f"{end - start:.3f}", "-vn", "-ac", "1", "-ar", "44100", "-b:a", "64k", str(out)])


# ---------------------------- Anki ----------------------------
def note_fields():
    names = anki("modelNames")
    candidates = ([NOTE_MODEL] if NOTE_MODEL else []) + ["Basic", "Básico"]
    model = next((m for m in candidates if m in names), None)
    if not model:
        raise RuntimeError("Tipo de nota não encontrado. Disponíveis: " + ", ".join(names)
                           + ". Ajuste NOTE_MODEL no topo do script.")
    fields = anki("modelFieldNames", modelName=model)
    return model, fields[0], fields[1]


def make_card(d):
    vid = str(d.get("video_id", ""))
    english = " ".join(str(d.get("english", "")).split())
    portuguese = " ".join(str(d.get("portuguese", "")).split())
    t = float(d.get("time", 0))
    deck = " ".join(str(d.get("deck") or "").split())[:100] or DECK
    if not re.fullmatch(r"[\w-]{6,20}", vid):
        raise RuntimeError("ID de vídeo inválido.")
    if not english:
        raise RuntimeError("A frase em inglês está vazia.")
    CACHE.mkdir(parents=True, exist_ok=True)

    start, end, approx = clip_bounds(vid, english, t)
    audio = fetch_audio(vid)
    fname = f"yt_{vid}_{int(start * 1000)}.mp3"
    out = CACHE / fname
    cut_audio(audio, start, end, out)

    model, f_front, f_back = note_fields()
    anki("createDeck", deck=deck)
    anki("storeMediaFile", filename=fname, data=base64.b64encode(out.read_bytes()).decode())
    try:
        anki("addNote", note={
            "deckName": deck,
            "modelName": model,
            "fields": {
                f_front: f"{html.escape(english)}<br>[sound:{fname}]",
                f_back: html.escape(portuguese),
            },
            "options": {"allowDuplicate": False, "duplicateScope": "deck"},
            "tags": ["youtube"],
        })
    except RuntimeError as e:
        if "duplicate" in str(e).lower():
            raise RuntimeError("Esse cartão já existe no baralho.")
        raise
    msg = f"Cartão criado em “{deck}” ({end - start:.1f}s de áudio)"
    return msg + " — áudio aproximado, confira." if approx else msg + "."


# ---------------------------- servidor ----------------------------
class Handler(BaseHTTPRequestHandler):
    def _send(self, code, body):
        raw = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        self._send(200, {"ok": True, "message": "servidor ativo"})

    def do_POST(self):
        # cabeçalho próprio: impede que outros sites do navegador usem este servidor
        if self.path != "/card" or self.headers.get("X-Anki-Client") != "1":
            return self._send(403, {"ok": False, "message": "Requisição recusada."})
        try:
            size = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(size))
            print(f"> {data.get('english', '')[:70]}")
            with LOCK:
                msg = make_card(data)
            print("  ok:", msg)
            self._send(200, {"ok": True, "message": msg})
        except Exception as e:  # noqa: BLE001
            print("  erro:", e)
            self._send(200, {"ok": False, "message": str(e)})

    def log_message(self, *args):
        pass


if __name__ == "__main__":
    if importlib.util.find_spec("yt_dlp") is None:
        print("AVISO: yt-dlp não instalado. Rode: pip install yt-dlp")
    if shutil.which("ffmpeg") is None:
        print("AVISO: ffmpeg não encontrado no PATH.")
    CACHE.mkdir(parents=True, exist_ok=True)
    print(f"Servidor pronto em http://127.0.0.1:{PORT}. Deixe esta janela e o Anki abertos.")
    try:
        ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrado.")

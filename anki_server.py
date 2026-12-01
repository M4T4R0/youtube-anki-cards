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
import os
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
# --- INÍCIO: sempre no começo da legenda (nunca recua procurando silêncio no áudio) ---
PAD_BEFORE = 0.10                   # segundos extras antes do início da legenda
START_OFFSET = 0.0                  # ajuste global do início: + atrasa, − adianta (ex.: 0.15)
SNAP_START_FORWARD = False          # True = se a legenda aparece ANTES da fala, avança até a fala começar
# --- FIM: calculado pela duração da frase e só "encaixado" num silêncio perto do fim previsto ---
SYLLABLES_PER_SEC = 4.2             # ritmo de fala usado quando a legenda não tem tempo por palavra
END_SNAP_WINDOW = 0.45              # procura um silêncio até ± isto em volta do fim previsto
PAD_AFTER = 0.25                    # folga depois da última palavra, quando termina numa pausa
PAD_AFTER_JOINED = 0.10             # folga quando NÃO há pausa (fala emendada: folga grande invade a próxima frase)
END_OFFSET = 0.0                    # ajuste global do fim: + estende, − encurta
SILENCE_DB = "-35dB"                # abaixo disso o áudio conta como silêncio
SILENCE_MIN = 0.20                  # silêncio mínimo (s). Pausas menores = a fala continua (narrador emendando)
COOKIES_BROWSER = None              # ex.: "chrome" ou "firefox", se o YouTube pedir login
CACHE = Path.home() / ".youtube_anki_cache"
# ============================================================

# --- Definidas pelo app (Electron). Rodando "python anki_server.py" direto, ficam vazias e tudo
#     funciona como antes: ffmpeg e yt-dlp são procurados no PATH / no Python. ---
PORT = int(os.environ.get("YTA_PORT") or PORT)
FFMPEG = os.environ.get("YTA_FFMPEG") or "ffmpeg"      # caminho do ffmpeg embutido
YTDLP_BIN = os.environ.get("YTA_YTDLP") or None        # caminho do yt-dlp embutido
DENO_BIN = os.environ.get("YTA_DENO") or None          # interpretador JS que o yt-dlp exige p/ YouTube
USER_CONFIG = os.environ.get("YTA_CONFIG") or None     # config.json editado pela janela do app
USERSCRIPT = os.environ.get("YTA_USERSCRIPT") or None  # userscript servido em /youtube_anki.user.js
VERSION = os.environ.get("YTA_VERSION") or "dev"
if os.environ.get("YTA_CACHE"):
    CACHE = Path(os.environ["YTA_CACHE"])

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
    base = [YTDLP_BIN] if YTDLP_BIN else [sys.executable, "-m", "yt_dlp"]
    cmd = base + ["--no-playlist", "--quiet", "--no-warnings"]
    if DENO_BIN:
        cmd += ["--js-runtimes", f"deno:{DENO_BIN}"]
    if FFMPEG != "ffmpeg":
        cmd += ["--ffmpeg-location", FFMPEG]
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
                    toks.append([w, start + off, None, True])
        else:
            # legenda manual: distribui as palavras ao longo do trecho
            ws = words_of(" ".join(s["utf8"] for s in segs))
            for k, w in enumerate(ws):
                toks.append([w, start + (end - start) * k / len(ws), None, False])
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
    best = None
    for i, tok in enumerate(tokens):
        if abs(tok[1] - t) > 30:
            continue
        sm = SequenceMatcher(None, words, norms[i:i + n + 6], autojunk=False)
        blocks = [b for b in sm.get_matching_blocks() if b.size >= min_block]
        if not blocks:
            continue
        matched = sum(b.size for b in blocks)
        a, z = i + blocks[0].b, i + blocks[-1].b + blocks[-1].size - 1
        # palavras da frase que não casaram nas pontas (ex.: a legenda baixada
        # escreve a última palavra diferente) entram no trecho mesmo assim
        a = max(0, a - blocks[0].a)
        z = min(len(tokens) - 1, z + (n - (blocks[-1].a + blocks[-1].size)))
        # (sem deduplicar por (a, z): janelas que começam antes da frase e casam só uma
        # parte chegavam primeiro, ocupavam a vaga com nota baixa e a janela perfeita era
        # descartada, o que fazia a frase "não ser encontrada")
        dist = max(0, tokens[a][1] - t, t - tokens[z][2])
        key = (round(matched / n, 3), -dist)
        if best is None or key > best[0]:
            best = (key, a, z)
    if best is None or best[0][0] < 0.6:
        return None
    _, a, z = best
    timed = all(tk[3] for tk in tokens[a:z + 1])
    return tokens[a][1], max(tokens[z][2], tokens[z][1] + 0.6), tokens[a][0], tokens[z][0], timed


def count_syllables(word):
    w = re.sub(r"[^a-z]", "", word.lower())
    if not w:
        return 1
    n = len(re.findall(r"[aeiouy]+", w))
    if w.endswith("e") and not w.endswith(("le", "ee", "ye")) and n > 1:
        n -= 1
    return max(1, n)


def estimate_duration(english):
    """Quanto a frase leva para ser dita, estimado pelas sílabas."""
    syl = sum(count_syllables(w) for w in words_of(english))
    return syl / SYLLABLES_PER_SEC + 0.15


def clip_bounds(vid, english, t):
    """Devolve (início, fim previsto, aproximado).

    Início = começo da legenda (sem olhar o áudio, para não recuar em fala emendada).
    Duração = tempo por palavra da legenda automática; se a legenda for manual
    (tempos distribuídos), usa a duração estimada pelas sílabas.
    """
    try:
        res = align(load_tokens(fetch_captions(vid)), english, t)
    except RuntimeError as e:
        print("  aviso:", e)
        res = None
    if res:
        cap_start, cap_end, w1, w2, timed = res
        cap_dur = cap_end - cap_start
        est = estimate_duration(english)
        # tempo por palavra: confia na legenda. Legenda manual: confia na duração dela, mas se
        # ela "fica na tela" bem mais que o necessário para falar a frase, usa a estimativa.
        dur = cap_dur if timed else min(cap_dur, est * 1.3)
        dur = min(max(dur, 0.6), 25)
        print(f"  legenda: '{w1}' … '{w2}' | {cap_start:.2f}s a {cap_end:.2f}s "
              f"({'tempo por palavra' if timed else 'tempo distribuído'}); "
              f"duração da legenda {cap_dur:.2f}s, estimada {est:.2f}s, usando {dur:.2f}s")
        start = max(0.0, cap_start - PAD_BEFORE + START_OFFSET)
        return start, cap_start + dur, False   # o fim previsto não depende de START_OFFSET
    # plano B: estima pela quantidade de palavras, terminando no instante do clique
    print(f"  legenda: frase NÃO encontrada, estimando pelo instante do clique ({t:.2f}s)")
    dur = estimate_duration(english) + 0.4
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


def silences(src, win_start, win_len, min_dur=None):
    """Intervalos de silêncio [início, fim|None], em segundos relativos a win_start."""
    p = subprocess.run(
        [FFMPEG, "-hide_banner", "-nostats", "-ss", f"{win_start:.3f}", "-t", f"{win_len:.3f}",
         "-i", str(src), "-vn", "-af", f"silencedetect=noise={SILENCE_DB}:d={min_dur or SILENCE_MIN}",
         "-f", "null", "-"],
        capture_output=True, text=True, encoding="utf-8", errors="replace")
    ivs, cur = [], None
    for line in p.stderr.splitlines():
        m1 = re.search(r"silence_start:\s*(-?[\d.]+)", line)
        m2 = re.search(r"silence_end:\s*(-?[\d.]+)", line)
        if m1:
            cur = [max(0.0, float(m1.group(1))), None]
            ivs.append(cur)
        elif m2 and cur is not None:
            cur[1] = float(m2.group(1))
    return ivs


def speech_start(src, start):
    """Só AVANÇA o início se a legenda aparece antes da fala (silêncio no início).
    Nunca recua: em fala emendada, "recuar até o silêncio anterior" puxava o
    trecho da frase anterior para dentro do cartão."""
    if not SNAP_START_FORWARD:
        return start, "início fixo na legenda"
    win_start = max(0.0, start - 0.1)
    rel = start - win_start
    try:
        ivs = silences(src, win_start, rel + 3.0, min_dur=0.30)
    except FileNotFoundError:
        return start, "ffmpeg não encontrado"
    inside = next((iv for iv in ivs if iv[0] <= rel and iv[1] is not None and iv[1] >= rel), None)
    if inside and inside[1] - rel <= 2.5:
        return win_start + inside[1] - PAD_BEFORE, f"avançou {inside[1] - rel:.2f}s até a fala começar"
    return start, "início fixo na legenda"


def speech_end(src, start, expected_end):
    """Encaixa o fim previsto no silêncio mais próximo (± END_SNAP_WINDOW).

    Sem silêncio por perto (narrador emendando, cortes secos do YouTube) usa
    a duração calculada + PAD_AFTER. Nunca passa de expected_end + END_SNAP_WINDOW,
    então a frase seguinte não entra no cartão.
    """
    hard_max = expected_end + END_SNAP_WINDOW + PAD_AFTER
    win_start = max(0.0, expected_end - END_SNAP_WINDOW)
    try:
        ivs = silences(src, win_start, END_SNAP_WINDOW * 2 + 0.3)
    except FileNotFoundError:
        return expected_end + PAD_AFTER_JOINED, "ffmpeg não encontrado, usando só a duração calculada"
    cands = [(win_start + iv[0], iv[1] - iv[0] if iv[1] is not None else None) for iv in ivs
             if win_start + iv[0] > start + 0.5]
    if not cands:
        return expected_end + PAD_AFTER_JOINED, "sem pausa perto do fim, usando a duração calculada"
    sil_start, sil_len = min(cands, key=lambda c: abs(c[0] - expected_end))
    tail = PAD_AFTER if sil_len is None else min(PAD_AFTER, sil_len / 2)
    end = min(sil_start + tail, hard_max)
    return end, f"fim encaixado numa pausa em {sil_start:.2f}s (previsto {expected_end:.2f}s)"


def cut_audio(src, start, end, out):
    run([FFMPEG, "-y", "-loglevel", "error", "-ss", f"{start:.3f}", "-i", str(src),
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


def auto_bounds(vid, english, t):
    """Calcula (início, fim, aproximado, áudio) sozinho, olhando legenda e áudio."""
    start, expected_end, approx = clip_bounds(vid, english, t)
    audio = fetch_audio(vid)
    if not approx:
        start, why_ini = speech_start(audio, start)
        print(f"  início: {start:.2f}s ({why_ini}); clique em {t:.2f}s")
    end, why = speech_end(audio, start, expected_end)
    end = max(end + END_OFFSET, start + 0.6)
    print(f"  áudio: {start:.2f}s a {end:.2f}s ({end - start:.2f}s; {why})")
    return start, end, approx, audio


def clip_for(d, vid, english, t):
    """Usa o início/fim escolhidos no navegador, se vierem; senão calcula sozinho."""
    try:
        s0, e0 = float(d["start"]), float(d["end"])
    except (KeyError, TypeError, ValueError):
        return auto_bounds(vid, english, t)
    if not (0 <= s0 < e0 <= s0 + 60):
        raise RuntimeError("Início/fim inválidos.")
    print(f"  áudio (ajustado à mão): {s0:.2f}s a {e0:.2f}s")
    return s0, e0, False, fetch_audio(vid)


def apply_user_config():
    """Relê o config.json (salvo pela janela do app) a cada pedido, sem precisar reiniciar."""
    global DECK, START_OFFSET, END_OFFSET, SNAP_START_FORWARD, COOKIES_BROWSER
    if not USER_CONFIG:
        return
    try:
        cfg = json.loads(Path(USER_CONFIG).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if not isinstance(cfg, dict):
        return

    def num(key, cur):
        try:
            return max(-3.0, min(3.0, float(cfg[key])))
        except (KeyError, TypeError, ValueError):
            return cur

    START_OFFSET = num("start_offset", START_OFFSET)
    END_OFFSET = num("end_offset", END_OFFSET)
    if isinstance(cfg.get("snap_start_forward"), bool):
        SNAP_START_FORWARD = cfg["snap_start_forward"]
    browser = cfg.get("cookies_browser")
    if browser in (None, "", "chrome", "firefox", "edge", "brave", "opera", "vivaldi", "chromium", "safari"):
        COOKIES_BROWSER = browser or None


def parse_request(d):
    apply_user_config()
    vid = str(d.get("video_id", ""))
    english = " ".join(str(d.get("english", "")).split())
    t = float(d.get("time", 0))
    if not re.fullmatch(r"[\w-]{6,20}", vid):
        raise RuntimeError("ID de vídeo inválido.")
    if not english:
        raise RuntimeError("A frase em inglês está vazia.")
    CACHE.mkdir(parents=True, exist_ok=True)
    return vid, english, t


def make_preview(d):
    """Corta o trecho e devolve o mp3 (base64) + início/fim, sem criar cartão."""
    vid, english, t = parse_request(d)
    start, end, approx, audio = clip_for(d, vid, english, t)
    out = CACHE / "preview.mp3"
    cut_audio(audio, start, end, out)
    note = "Áudio estimado (a frase não foi achada na legenda): confira e ajuste." if approx else ""
    return {"ok": True, "start": start, "end": end, "approx": approx, "message": note,
            "audio": base64.b64encode(out.read_bytes()).decode()}


def make_card(d):
    portuguese = " ".join(str(d.get("portuguese", "")).split())
    deck = " ".join(str(d.get("deck") or "").split())[:100] or DECK
    vid, english, t = parse_request(d)

    start, end, approx, audio = clip_for(d, vid, english, t)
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
        if self.path.split("?")[0] == "/youtube_anki.user.js" and USERSCRIPT and Path(USERSCRIPT).is_file():
            raw = Path(USERSCRIPT).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/javascript; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
            return
        self._send(200, {"ok": True, "message": "servidor ativo", "version": VERSION})

    def do_POST(self):
        # cabeçalho próprio: impede que outros sites do navegador usem este servidor
        if self.path not in ("/card", "/preview") or self.headers.get("X-Anki-Client") != "1":
            return self._send(403, {"ok": False, "message": "Requisição recusada."})
        try:
            size = int(self.headers.get("Content-Length", 0))
            data = json.loads(self.rfile.read(size))
            if self.path == "/preview":
                print(f"> prévia: {data.get('english', '')[:70]}")
                with LOCK:
                    body = make_preview(data)
                return self._send(200, body)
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
    for _stream in (sys.stdout, sys.stderr):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:  # noqa: BLE001
            pass
    if not YTDLP_BIN and importlib.util.find_spec("yt_dlp") is None:
        print("AVISO: yt-dlp não instalado. Rode: pip install yt-dlp")
    if FFMPEG == "ffmpeg" and shutil.which("ffmpeg") is None:
        print("AVISO: ffmpeg não encontrado no PATH.")
    CACHE.mkdir(parents=True, exist_ok=True)
    print(f"Servidor pronto em http://127.0.0.1:{PORT}. Deixe esta janela e o Anki abertos.")
    try:
        ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrado.")

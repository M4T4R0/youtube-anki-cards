# YouTube → Anki (Language Reactor)

Cria cartões do Anki com **um clique** enquanto você assiste a vídeos no YouTube com o [Language Reactor](https://www.languagereactor.com/).

- **Frente:** a frase em inglês + o áudio da frase, cortado do próprio vídeo
- **Verso:** a tradução
- Sem imagem, sem configuração complicada

> *English summary: a tiny Tampermonkey userscript + local Python server that turns the subtitle currently shown by Language Reactor on YouTube into an Anki card (sentence + translation + audio clip cut from the video).*

## Como funciona

1. O **userscript** (`youtube_anki.user.js`) lê, na página do YouTube, a legenda em inglês e a tradução que o Language Reactor mostra na tela.
2. Ele envia a frase, a tradução e o momento do vídeo para o **servidor local** (`anki_server.py`).
3. O servidor baixa a legenda do YouTube (yt-dlp) para achar o início e o fim exatos da frase, corta o áudio (ffmpeg) e cria o cartão no Anki (AnkiConnect).

Tudo roda no seu computador. Nada é enviado para servidores de terceiros além do que o yt-dlp já baixa do YouTube.

## Requisitos

- [Anki](https://apps.ankiweb.net/) com o plugin [AnkiConnect](https://ankiweb.net/shared/info/2055492159) (código `2055492159`)
- Python 3
- [ffmpeg](https://ffmpeg.org/) no PATH
- [yt-dlp](https://github.com/yt-dlp/yt-dlp)
- Extensão [Tampermonkey](https://www.tampermonkey.net/) (ou similar) no navegador
- Extensão Language Reactor

## Instalação

```bash
# 1. ffmpeg
winget install Gyan.FFmpeg        # Windows (feche e abra o terminal depois)
# brew install ffmpeg             # macOS
# sudo apt install ffmpeg         # Linux (Debian/Ubuntu)

# 2. yt-dlp
pip install yt-dlp
```

3. No Tampermonkey, crie um script novo, apague o conteúdo e cole o arquivo `youtube_anki.user.js`.

## Uso

1. Abra o Anki e deixe aberto.
2. Rode o servidor e deixe a janela aberta:
   ```bash
   python anki_server.py
   ```
3. No YouTube, com a legenda do Language Reactor na tela, aperte **Alt+C** ou clique no botão **＋ Anki**.
4. Confira a frase, a tradução e o **nome do baralho** (ele lembra o último usado e cria o baralho se não existir; use `::` para subbaralhos, como `Inglês::Marvel`). Aperte **Ctrl+Enter** para criar o cartão.

O primeiro cartão de cada vídeo demora alguns segundos, porque baixa o áudio. Os seguintes saem quase na hora.

## Configuração

No topo do `anki_server.py`:

| Opção | O que faz |
|---|---|
| `DECK` | Baralho padrão |
| `NOTE_MODEL` | Tipo de nota. `None` detecta "Basic"/"Básico"; ou escreva o nome exato |
| `LANG` | Idioma da legenda do vídeo (`en`) |
| `PAD_BEFORE` / `PAD_AFTER` | Folga, em segundos, antes e depois da frase |
| `COOKIES_BROWSER` | `"chrome"` ou `"firefox"`, se o YouTube pedir login no download |

No topo do `youtube_anki.user.js`: atalho (`HOTKEY`), baralho sugerido na primeira vez (`DEFAULT_DECK`) e os seletores do Language Reactor (`SEL`).

## Limitações

- Os nomes de classe (`lln-...`) são do Language Reactor e podem mudar numa atualização dele. Se o botão disser que não achou a legenda, ajuste `SEL` no userscript.
- A tradução vem do Language Reactor e às vezes chega cortada no meio da frase. Por isso a janelinha deixa você editar antes de salvar.
- Vídeos sem legenda em inglês baixável geram o cartão com um áudio **estimado**; a mensagem avisa para conferir.
- O corte de áudio usa a legenda do YouTube, que (principalmente a automática) pode ter pequenas imprecisões de tempo.

## Uso responsável

Ferramenta para **estudo pessoal**. Respeite os termos do YouTube e os direitos autorais dos criadores; não redistribua os áudios dos seus cartões. Este projeto não é afiliado ao YouTube, ao Language Reactor, ao Anki, ao AnkiConnect nem ao yt-dlp.

## Licença

[MIT](LICENSE)

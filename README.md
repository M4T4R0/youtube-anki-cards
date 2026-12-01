# YouTube → Anki (Language Reactor)

Cria cartões do Anki com **um clique** enquanto você assiste a vídeos no YouTube com o [Language Reactor](https://www.languagereactor.com/).

- **Frente:** a frase em inglês + o áudio da frase, cortado do próprio vídeo
- **Verso:** a tradução
- Sem imagem, sem configuração complicada

> *English summary: a small desktop app + browser userscript that turns the subtitle currently shown by Language Reactor on YouTube into an Anki card (sentence + translation + audio clip cut from the video). The installer bundles everything (server, yt-dlp, Deno, ffmpeg): no Python or ffmpeg needed.*

## Instalação fácil (recomendada)

Não precisa instalar Python, ffmpeg nem yt-dlp: está tudo dentro do instalador.

1. Baixe o instalador da sua máquina na aba [**Releases**](../../releases/latest):
   - **Windows:** `YouTube-Anki-Setup-x.y.z.exe`
   - **Mac (chip M1 ou mais novo):** `YouTube-Anki-x.y.z-mac-arm64.dmg`
   - **Linux:** `YouTube-Anki-x.y.z-linux-x86_64.AppImage` (`chmod +x` e abra)
2. Abra o app. Ele mostra três passos e diz o que falta:
   1. **Anki** aberto, com o complemento [AnkiConnect](https://ankiweb.net/shared/info/2055492159) (código `2055492159`)
   2. **Programa de áudio**: liga sozinho
   3. **Navegador**: instale o [Tampermonkey](https://www.tampermonkey.net/) e o Language Reactor, depois clique em **Instalar o script no Tampermonkey**
3. No YouTube, com a legenda do Language Reactor na tela, aperte **Alt+C** (ou o botão **＋ Anki**).

O app fica na bandeja (ao lado do relógio) e atualiza o yt-dlp sozinho, porque o YouTube muda toda hora.

### "O Windows protegeu o computador" / "desenvolvedor não identificado"

Os instaladores **não são assinados** (assinatura custa dinheiro todo ano), então o sistema avisa na primeira vez. O código é aberto e o instalador é gerado pelo GitHub Actions deste repositório.

- **Windows:** clique em **Mais informações** → **Executar assim mesmo**.
- **Mac:** abra o `.dmg`, arraste para Aplicações. Na primeira vez, vá em **Ajustes do Sistema → Privacidade e Segurança**, role até o aviso do app e clique em **Abrir mesmo assim**. Se preferir o Terminal: `xattr -cr "/Applications/YouTube Anki.app"`.
- **Linux:** `chmod +x YouTube-Anki-*.AppImage && ./YouTube-Anki-*.AppImage`

### Se o Tampermonkey não rodar o script (Chrome)

Em `chrome://extensions` → Tampermonkey → **Detalhes** → ative **Permitir scripts de usuário**.

## Uso

1. Abra o Anki e deixe aberto.
2. No YouTube, com a legenda do Language Reactor na tela, aperte **Alt+C** ou clique no botão **＋ Anki**.
3. Confira a frase, a tradução e o **nome do baralho** (ele lembra o último usado e cria o baralho se não existir; use `::` para subbaralhos, como `Inglês::Marvel`). Aperte **Ctrl+Enter** para criar o cartão.
4. Se o áudio ficou um pouco cedo ou tarde, ajuste **Início** e **Fim** na janelinha (passos de 0,05 s) ou use **Mover tudo**.

O primeiro cartão de cada vídeo demora alguns segundos, porque baixa o áudio. Os seguintes saem quase na hora.

### Ajustes do app

Na janela do app, em **Ajustes**: deslocar o início/fim de todos os áudios (útil se o seu vídeo ou narrador costuma sair sempre um pouco cedo ou tarde), abrir com o computador, usar o login do navegador se o YouTube pedir, atualizar o yt-dlp e limpar os áudios baixados.

## Como o corte do áudio é calculado

- **Início:** o começo da legenda, menos 0,10 s. O áudio não é usado para "recuar" o início (isso puxava o fim da frase anterior quando o narrador emenda as falas).
- **Duração:** legenda automática → tempo real de cada palavra; legenda manual → a duração da legenda, limitada por uma estimativa pelas sílabas. O fim é encaixado numa pausa perto do fim previsto; sem pausa, usa a duração calculada.
- Vídeos sem legenda em inglês baixável geram o cartão com um áudio **estimado**; a mensagem avisa para conferir.

## Instalação manual (avançado)

Para quem prefere rodar o servidor sem o app:

```
# 1. ffmpeg
winget install Gyan.FFmpeg        # Windows (feche e abra o terminal depois)
# brew install ffmpeg             # macOS
# sudo apt install ffmpeg         # Linux (Debian/Ubuntu)

# 2. yt-dlp (mantenha atualizado) + Deno (o YouTube exige um interpretador de JavaScript)
pip install -U yt-dlp
winget install DenoLand.Deno      # ou: brew install deno

# 3. servidor (deixe a janela aberta)
python anki_server.py
```

Depois, no Tampermonkey, crie um script novo e cole o conteúdo de `youtube_anki.user.js`.

Opções no topo do `anki_server.py`:

| Opção                                 | O que faz                                                              |
| ------------------------------------- | ---------------------------------------------------------------------- |
| `DECK`                                | Baralho padrão                                                         |
| `NOTE_MODEL`                          | Tipo de nota. `None` detecta "Basic"/"Básico"; ou escreva o nome exato |
| `LANG`                                | Idioma da legenda do vídeo (`en`)                                      |
| `START_OFFSET` / `END_OFFSET`         | Desloca o início / o fim do áudio (segundos)                           |
| `PAD_BEFORE` / `PAD_AFTER`            | Folga antes e depois da frase                                          |
| `SNAP_START_FORWARD`                  | Avança o início se a legenda aparece antes da fala                     |
| `COOKIES_BROWSER`                     | `"chrome"` ou `"firefox"`, se o YouTube pedir login no download        |

## Para desenvolvedores: gerar os instaladores

**Pelo GitHub (o jeito normal):** crie uma tag e envie. O workflow `.github/workflows/release.yml` gera Windows, macOS e Linux e cria um rascunho em *Releases*.

```
git tag v1.0.0
git push origin v1.0.0
```

**Local (para testar o app sem instalador):**

```
cd app
npm install
npm start          # usa o Python do seu computador (python / python3)
npm test           # testa o gerenciador do servidor
```

Para um instalador local: `pip install pyinstaller`, depois
`python -m PyInstaller --noconfirm --clean --onedir --name anki_server --distpath app/resources/server anki_server.py`,
`cd app && npm install && node scripts/prepare-resources.js && npx electron-builder`.

## Limitações

- Os nomes de classe (`lln-...`) são do Language Reactor e podem mudar numa atualização dele. Se o botão disser que não achou a legenda, ajuste `SEL` no userscript.
- A tradução vem do Language Reactor e às vezes chega cortada no meio da frase. Por isso a janelinha deixa você editar antes de salvar.
- O corte usa a legenda do YouTube, que (principalmente a automática) pode ter pequenas imprecisões de tempo.
- O YouTube muda com frequência e pode quebrar o download até o yt-dlp ser atualizado (o app tenta atualizar sozinho).

## Uso responsável

Ferramenta para **estudo pessoal**. Respeite os termos do YouTube e os direitos autorais dos criadores; não redistribua os áudios dos seus cartões. Este projeto não é afiliado ao YouTube, ao Language Reactor, ao Anki, ao AnkiConnect nem ao yt-dlp.

## Licença

[MIT](LICENSE). Os instaladores incluem programas de terceiros com licenças próprias: veja [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

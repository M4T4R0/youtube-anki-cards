# Programas de terceiros incluídos nos instaladores

O instalador do app leva junto, sem modificar, os programas abaixo. Cada um mantém a sua licença.

| Programa | Para que serve | Licença | Site |
| --- | --- | --- | --- |
| Electron | janela e bandeja do app | MIT | https://www.electronjs.org/ |
| yt-dlp (+ yt-dlp-ejs) | baixar legenda e áudio do YouTube | Unlicense (o executável oficial inclui componentes com outras licenças livres) | https://github.com/yt-dlp/yt-dlp |
| Deno | interpretador de JavaScript exigido pelo yt-dlp para o YouTube | MIT | https://deno.com/ |
| FFmpeg (via `ffmpeg-static`) | cortar o áudio | LGPL/GPL, conforme a compilação; código-fonte em ffmpeg.org | https://ffmpeg.org/ |
| Python + PyInstaller | executar o servidor local | PSF / GPL com exceção para programas gerados | https://www.pyinstaller.org/ |

Este projeto não é afiliado a nenhum deles.

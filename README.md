# Nova Launcher

Лёгкий лаунчер Minecraft на Electron с собственным интерфейсом: скачивание версий с серверов Mojang, поддержка **Fabric / Forge / NeoForge**, профили игроков, скины и живая консоль с логами игры.

![Главная](docs/screenshot.png)

## Возможности

- **Установка версий Minecraft** — релизы и снапшоты прямо с серверов Mojang: `client.jar`, библиотеки, natives, ассеты (с проверкой SHA-1 и общим прогрессом).
- **Загрузчики модов** — Fabric, Forge, NeoForge. Список версий подтягивается из официальных метаданных, установщики Forge/NeoForge запускаются автоматически.
- **Каталог модов** — поиск и установка модов с Modrinth прямо в лаунчере, с фильтрацией по версии игры и загрузчику, автоустановкой обязательных зависимостей, включением/отключением и удалением модов.
- **Профили** — свой ник, версия, память и аргументы для каждого профиля; быстрый запуск с главного экрана.
- **Перенос игры на другой диск** — одна кнопка в настройках: версии, библиотеки, ассеты, моды и миры копируются в новую папку, проверяются и только потом удаляются со старого места.
- **Скины** — предпросмотр в лаунчере (2D-рендер из PNG), загрузка своего `64×64` PNG или подгрузка по нику из сервисов Mojang.
- **Java** — автоматический поиск установленных JDK/JRE, подбор нужной версии и скачивание Temurin JRE одной кнопкой.
- **Логи** — консоль с раздельными каналами (игра / лаунчер / установка), запись логов в файлы.
- **Настройки** — папка игры, объём памяти, разрешение, флаги JVM, скрытие лаунчера при запуске.

## Запуск

Требуется только [Node.js](https://nodejs.org/) (18+) для запуска из исходников.

```powershell
npm install
npm start
```

Полезные команды:

```powershell
npm run dev     # запуск с DevTools
npm run smoke   # быстрый автотест: старт окна, проверка UI, скриншот .smoke.png
npm run icon    # пересобрать assets/icon.ico из assets/icon-256.png
```

## Установщик

```powershell
npm install
npm run installer
```

Готовый файл: `installer\NovaLauncher-Setup-1.0.0.exe` (~84 МБ). Это обычный установщик NSIS: выбор папки установки, ярлыки на рабочем столе и в меню «Пуск», удаление через «Приложения и возможности». Установка идёт в профиль пользователя, права администратора не нужны.

Сборка не подписана сертификатом, поэтому Windows SmartScreen при первом запуске может показать предупреждение: «Подробнее» → «Выполнить в любом случае». Для публичного релиза желательно купить код-сертификат (EV или OV) и указать его в `CSC_LINK`/`CSC_KEY_PASSWORD` — тогда предупреждения не будет.

Портативная версия без установки собирается командой `npm run dist` в `dist\Nova Launcher-win32-x64`.

## Рекламный ролик (Shorts)

Готовые вертикальные ролики:

- `shorts\NovaLauncher-short.mp4` — 1080×1920, 26,4 секунды, 30 fps, со звуком; подпись в `shorts\caption.txt`.
- `shorts\NovaLauncher-short-2.mp4` — 1080×1920, 16,2 секунды, 30 fps, со звуком; быстрый формат «4 причины» и подпись в `shorts\caption2.txt`.

Оба подходят для YouTube Shorts, TikTok и Reels.

Сценарий первого: «Ставить моды вручную?» → главный экран → каталог Modrinth с установкой → автозависимости → Fabric/Forge/NeoForge → перенос игры на другой диск → призыв скачать.

Сценарий второго: «4 причины попробовать» → запуск в один клик → моды и зависимости → версии и загрузчики → переезд на другой диск → аутро с ссылкой.

Пересобрать ролик (нужен `ffmpeg` в PATH):

```powershell
npm run shorts:shots      # снимает экраны лаунчера в .shorts\shots
npm run shorts:render     # рендерит кадры в .shorts\frames
npm run shorts:audio      # синтезирует фоновую музыку
ffmpeg -framerate 30 -i .shorts/frames/f_%05d.jpg -i .shorts/soundtrack.wav -c:v libx264 -preset slow -crf 18 -pix_fmt yuv420p -c:a aac -b:a 192k -shortest -movflags +faststart shorts\NovaLauncher-short.mp4

npm run shorts2:preview   # быстрый предпросмотр ключевых кадров второго ролика
npm run shorts2:render    # кадры второго ролика в .shorts2\frames
node tools/shorts-audio.js 16.2 120 .shorts2/soundtrack.wav
ffmpeg -framerate 30 -i .shorts2/frames/f_%05d.jpg -i .shorts2/soundtrack.wav -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -c:a aac -b:a 160k -shortest -movflags +faststart shorts\NovaLauncher-short-2.mp4
```

Для охватов в Shorts/TikTok лучше заменить встроенную музыку на трендовый звук из библиотеки площадки — видео можно загрузить без звука, платформа сама предложит аудио.

## Где лежат данные

| Что | Путь |
|-----|------|
| Настройки и профили | `%APPDATA%\NovaLauncher\config.json` |
| Кеш метаданных Mojang | `%APPDATA%\NovaLauncher\meta` |
| Скины профилей | `%APPDATA%\NovaLauncher\skins` |
| Логи запусков | `%APPDATA%\NovaLauncher\logs` |
| Скачанная Java | `%APPDATA%\NovaLauncher\java` |
| Файлы игры по умолчанию | `%APPDATA%\.minecraft` |

Любую папку игры можно указать в настройках (например, существующую установку с модами).

## Как это работает

```
src/main/
  main.js       — окно, жизненный цикл, режим smoke-теста
  ipc.js        — IPC-канал между интерфейсом и главным процессом
  config.js     — настройки и профили
  net.js        — HTTP-загрузчик с прогрессом, повторами и SHA-1
  mojang.js     — манифест версий и version.json
  versions.js   — установленные версии, склейка inheritsFrom (Forge/Fabric)
  install.js    — установка client.jar, библиотек, natives и ассетов
  loaders.js    — Fabric / Forge / NeoForge
  java.js       — поиск Java и загрузка Temurin JRE
  launch.js     — сборка аргументов JVM и запуск игры, логи
  skins.js      — загрузка и предпросмотр скинов
  mods.js       — каталог Modrinth: поиск, установка модов и зависимостей
  movedir.js    — перенос папки игры на другой диск с проверкой файлов
src/renderer/   — интерфейс (HTML/CSS/JS без фреймворков)
src/preload.js  — безопасный мост contextBridge
tools/          — генератор иконки и E2E-тест
```

### Проверка end-to-end

`tools/e2e.js` полностью устанавливает Minecraft 1.20.1 в `.test-mc`, собирает команду запуска, запускает игру и проверяет, что процесс жив. `tools/e2e-forge.js`, `tools/e2e-fabric.js` и `tools/e2e-neoforge.js` проверяют свежие сборки Forge, Fabric и NeoForge; `tools/check-forge.js` — быстрый перезапуск уже установленной Forge-сборки. `tools/e2e-mods.js` проверяет поиск модов, установку вместе с зависимостями и удаление, `tools/e2e-move.js` — перенос папки игры между путями.

```powershell
npm run e2e
npm run e2e:forge
npm run e2e:fabric
npm run e2e:neoforge
npm run e2e:mods
npm run e2e:move
```

## Ограничения

- **Авторизация offline**: вход по нику без Microsoft-аккаунта. Для игры на лицензионных серверах нужна отдельная авторизация (не входит в эту версию).
- **Скины**: лаунчер умеет показывать и хранить скин, но ванильный Minecraft не позволяет менять скин без аккаунта — для отображения в игре используется мод CustomSkinLoader (копия скина кладётся в `<gameDir>\skins`).
- **Моды**: каталог работает с Modrinth. Ставятся обычные `.jar`-моды, совместимые с выбранной версией игры и загрузчиком; обязательные зависимости (например, Fabric API или Sodium для Iris) скачиваются автоматически, необязательные — нет.
- **Сборка**: `npm run dist` собирает переносимую папку `dist\Nova Launcher-win32-x64`, `npm run installer` — установщик NSIS в `installer\`. Код-сертификата нет, поэтому SmartScreen может предупреждать при запуске установщика.

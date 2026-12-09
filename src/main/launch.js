'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const config = require('./config');
const paths = require('./paths');
const bus = require('./bus');
const java = require('./java');
const versions = require('./versions');
const install = require('./install');
const { rulesAllow } = require('./rules');
const { libraryArtifact } = require('./install');
const { BrowserWindow } = require('electron');

let current = null; // { child, profileId, startedAt, logStream }
let launchState = { status: 'idle', profileId: null, code: null, message: 'Готов к запуску' };

function setWindowVisible(visible) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    if (visible) win.show();
    else win.hide();
  }
}

function setState(next) {
  launchState = { ...launchState, ...next };
  bus.send('launch', launchState);
}

function getState() {
  return launchState;
}

function classifyLine(line) {
  if (/ERROR|FATAL|Exception|Caused by/i.test(line)) return 'err';
  if (/\bWARN(ING)?\b/i.test(line)) return 'warn';
  if (/\bINFO\b/i.test(line)) return 'dim';
  return 'out';
}

const ANSI_RE = /\x1b\[[0-9;]*m/g;

/** Minecraft пишет в stdout XML-события log4j — превращаем их в читаемые строки. */
function makeStreamHandler(writeLog) {
  let pending = '';

  const emitBlock = (block) => {
    const level = (block.match(/level="([A-Z]+)"/) || [])[1] || '';
    const logger = (block.match(/logger="([^"]+)"/) || [])[1] || '';
    const prefix = logger && logger.length > 6 ? `[${logger}] ` : '';
    const lvl = /ERROR|FATAL/.test(level) ? 'err' : level === 'WARN' ? 'warn' : level === 'INFO' ? 'dim' : 'out';

    const message = (block.match(/<log4j:Message><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Message>/) || [])[1];
    if (message) {
      for (const raw of message.split(/\r?\n/)) {
        if (!raw.trim()) continue;
        writeLog(lvl, prefix + raw);
      }
    }
    const throwable = (block.match(/<log4j:Throwable><!\[CDATA\[([\s\S]*?)\]\]><\/log4j:Throwable>/) || [])[1];
    if (throwable) {
      for (const line of throwable.split(/\r?\n/).slice(0, 30)) {
        if (line.trim()) writeLog('err', line);
      }
    }
  };

  const handler = (buf) => {
    pending = (pending + buf.toString('utf8')).replace(ANSI_RE, '');

    if (pending.includes('<log4j')) {
      const closeTag = '</log4j:Event>';
      let idx;
      while ((idx = pending.indexOf(closeTag)) !== -1) {
        const block = pending.slice(0, idx + closeTag.length);
        pending = pending.slice(idx + closeTag.length);
        if (block.includes('<log4j:Event')) emitBlock(block);
      }
      return;
    }

    const lines = pending.split(/\r?\n/);
    pending = lines.pop() || '';
    for (const line of lines) {
      if (line.trim()) writeLog(classifyLine(line), line.trimEnd());
    }
  };

  handler.flush = () => {
    if (pending.trim()) writeLog('out', pending.trim());
    pending = '';
  };
  return handler;
}

function offlineUuid(nick) {
  const hash = crypto.createHash('md5').update('OfflinePlayer:' + nick, 'utf8').digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function substitute(value, vars) {
  return String(value).replace(/\$\{([^}]+)\}/g, (whole, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) {
      const v = vars[key];
      return v == null ? '' : String(v);
    }
    return whole;
  });
}

function flattenArgs(list, vars) {
  const out = [];
  for (const item of list || []) {
    if (typeof item === 'string') {
      out.push(substitute(item, vars));
    } else if (item && item.value !== undefined) {
      if (!rulesAllow(item.rules)) continue;
      const values = Array.isArray(item.value) ? item.value : [item.value];
      for (const v of values) out.push(substitute(v, vars));
    }
  }
  return out;
}

function flattenJvmArgs(list, vars) {
  // В jvm-аргументах объекты с rules тоже встречаются (например -XstartOnFirstThread)
  const out = [];
  for (const item of list || []) {
    if (typeof item === 'string') out.push(substitute(item, vars));
    else if (item && item.value !== undefined) {
      if (!rulesAllow(item.rules)) continue;
      const values = Array.isArray(item.value) ? item.value : [item.value];
      for (const v of values) out.push(substitute(v, vars));
    }
  }
  return out;
}

function classpathOf(versionJson, gameDir) {
  const entries = [];
  const seen = new Set();
  const add = (p) => {
    const key = p.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(p);
  };
  for (const lib of versionJson.libraries || []) {
    if (!rulesAllow(lib.rules)) continue;
    const art = libraryArtifact(lib);
    if (!art) continue;
    add(path.join(gameDir, 'libraries', art.rel));
  }
  // Forge/NeoForge через BootstrapLauncher сами собирают модуль minecraft из
  // slim-джара; если положить ещё и ванильный jar на classpath, JPMS падает
  // с конфликтом пакетов. Fabric и ваниль базовый jar, наоборот, нужен.
  const viaBootstrap = /bootstraplauncher|modlauncher/i.test(String(versionJson.mainClass || ''));
  const clientJar = path.join(gameDir, 'versions', versionJson.jarId || versionJson.id, `${versionJson.jarId || versionJson.id}.jar`);
  if (!viaBootstrap) add(clientJar);
  return { classpath: entries.join(process.platform === 'win32' ? ';' : ':'), missing: entries, clientJar };
}

async function buildLaunch(profile) {
  const cfg = config.get();
  const gameDir = cfg.gameDir;
  const versionId = profile.versionId;
  if (!versionId) throw new Error('В профиле не выбрана версия Minecraft');

  const versionJson = await versions.resolveVersion(versionId);
  const jarId = versionJson.jarId || versionId;
  const natives = path.join(gameDir, 'versions', jarId, 'natives');
  await fsp.mkdir(natives, { recursive: true });

  // Для Fabric/Forge часть библиотек появляется только после установки загрузчика —
  // докачиваем отсутствующие перед запуском.
  const fetched = await install.ensureLibraries(versionJson, gameDir).catch((err) => {
    bus.log('launcher', 'warn', 'Не удалось проверить библиотеки: ' + err.message);
    return 0;
  });
  if (fetched) bus.log('launcher', 'ok', `Догружено библиотек: ${fetched}`);

  const requiredMajor = (versionJson.javaVersion && versionJson.javaVersion.majorVersion) || 8;
  const javaInfo = await java.resolveJava(profile.javaPath || cfg.javaPath, requiredMajor);
  if (!javaInfo) {
    throw new Error(`Не найдена Java ${requiredMajor}. Установите её в настройках лаунчера.`);
  }
  if (javaInfo.major < requiredMajor) {
    throw new Error(
      `Для этой версии нужна Java ${requiredMajor} или новее, а выбрана Java ${javaInfo.major} (${javaInfo.path})`
    );
  }

  const nick = (profile.nick || 'Player').trim().slice(0, 16) || 'Player';
  const uuid = offlineUuid(nick);
  const memory = Math.max(512, Number(profile.memoryMb || cfg.memoryMb) || 4096);
  const width = Number(profile.width || cfg.width) || 1280;
  const height = Number(profile.height || cfg.height) || 720;
  const customRes = Boolean(profile.width || cfg.width);

  const { classpath } = classpathOf(versionJson, gameDir);
  const vars = {
    auth_player_name: nick,
    version_name: versionId,
    game_directory: gameDir,
    assets_root: path.join(gameDir, 'assets'),
    game_assets: path.join(gameDir, 'assets', 'virtual', 'legacy'),
    assets_index_name: (versionJson.assetIndex && versionJson.assetIndex.id) || versionJson.assets || 'legacy',
    auth_uuid: uuid,
    auth_access_token: '0',
    auth_session: '0',
    user_type: 'legacy',
    version_type: versionJson.type || 'release',
    natives_directory: natives,
    launcher_name: 'NovaLauncher',
    launcher_version: '1.0.0',
    classpath,
    classpath_separator: process.platform === 'win32' ? ';' : ':',
    library_directory: path.join(gameDir, 'libraries'),
    user_properties: '{}',
    clientid: 'nova',
    auth_xuid: '',
    resolution_width: String(width),
    resolution_height: String(height),
    quickPlayPath: '',
    quickPlaySingleplayer: '',
    quickPlayMultiplayer: '',
    quickPlayRealms: '',
  };

  const jvm = [];
  jvm.push(`-Xmx${memory}M`);
  jvm.push(`-Xms${Math.min(memory, 2048)}M`);
  const extra = String(profile.jvmArgs || cfg.jvmArgs || '').trim();
  if (extra) jvm.push(...extra.split(/\s+/).filter(Boolean));
  const loggingCfg = await installLoggingPath(versionJson, gameDir);
  if (loggingCfg) jvm.push(loggingCfg);

  const baseJvm = versionJson.arguments && versionJson.arguments.jvm
    ? flattenJvmArgs(versionJson.arguments.jvm, vars)
    : ['-Djava.library.path=${natives_directory}', '-cp', '${classpath}'];
  jvm.push(...flattenJvmArgs(baseJvm, vars));

  // Если в аргументах Mojang есть -cp, отдельный -cp не нужен
  if (!jvm.includes('-cp') && !jvm.includes('-classpath')) {
    jvm.push('-cp', classpath);
  }

  jvm.push('-Dminecraft.launcher.brand=NovaLauncher');
  jvm.push('-Dminecraft.launcher.version=1.0.0');

  const gameArgs = [];
  if (Array.isArray(versionJson.arguments && versionJson.arguments.game)) {
    gameArgs.push(...flattenArgs(versionJson.arguments.game, vars));
  } else if (versionJson.minecraftArguments) {
    gameArgs.push(...substitute(versionJson.minecraftArguments, vars).split(/\s+/).filter(Boolean));
  }
  if (!gameArgs.includes('--width') && customRes) {
    gameArgs.push('--width', String(width), '--height', String(height));
  }
  if (cfg.fullscreen && !gameArgs.includes('--fullscreen')) gameArgs.push('--fullscreen');

  const mainClass = versionJson.mainClass || 'net.minecraft.client.main.Main';
  const args = [...jvm, mainClass, ...gameArgs];

  return {
    command: javaInfo.path,
    args,
    cwd: gameDir,
    javaInfo,
    versionId,
    jarId,
    memory,
    nick,
    uuid,
  };
}

async function installLoggingPath(versionJson, gameDir) {
  const logCfg = versionJson.logging && versionJson.logging.client;
  if (!logCfg || !logCfg.file || !logCfg.argument) return null;
  const file = path.join(gameDir, 'assets', 'log_configs', logCfg.file.id);
  try {
    await fsp.access(file);
  } catch {
    return null;
  }
  return substitute(logCfg.argument, { path: file });
}

async function play(profileId) {
  if (current) throw new Error('Игра уже запущена');
  const profile = config.getProfile(profileId);
  if (!profile) throw new Error('Профиль не найден');

  setState({ status: 'preparing', profileId: profile.id, code: null, message: 'Подготовка…' });
  bus.progress('launch', 'Подготовка к запуску', 0, 'чтение версии');

  let built;
  try {
    built = await buildLaunch(profile);
  } catch (err) {
    setState({ status: 'error', message: err.message });
    bus.progress('launch', 'Ошибка', 0, '');
    bus.log('game', 'err', err.message);
    throw err;
  }

  const logDir = paths.logsDir();
  await fsp.mkdir(logDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logFile = path.join(logDir, `game-${stamp}.log`);
  const logStream = fs.createWriteStream(logFile, { flags: 'a' });
  const writeLog = (level, text) => {
    logStream.write(`[${new Date().toISOString()}] [${level}] ${text}\n`);
    bus.log('game', level, text);
  };

  writeLog('info', `Nova Launcher 1.0.0 · ${built.versionId} · ${built.nick}`);
  writeLog('dim', `${built.command} ${built.args.join(' ')}`);

  bus.progress('launch', 'Запуск Minecraft', 50, '');
  let child;
  try {
    child = spawn(built.command, built.args, {
      cwd: built.cwd,
      windowsHide: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env },
    });
  } catch (err) {
    setState({ status: 'error', message: err.message });
    writeLog('err', 'Не удалось запустить Java: ' + err.message);
    throw err;
  }

  current = { child, profileId: profile.id, startedAt: Date.now(), logFile, logStream };
  setState({ status: 'running', profileId: profile.id, code: null, message: 'Игра запущена' });
  bus.progress('launch', 'Игра запущена', 100, '');

  config.upsertProfile({ id: profile.id, lastPlayed: Date.now() });
  if (config.get().closeOnLaunch) {
    setTimeout(() => setWindowVisible(false), 1200);
  }

  const flushStdout = makeStreamHandler(writeLog);
  const flushStderr = makeStreamHandler(writeLog);
  child.stdout.on('data', flushStdout);
  child.stderr.on('data', flushStderr);

  child.on('error', (err) => {
    writeLog('err', 'Ошибка процесса: ' + err.message);
  });

  child.on('exit', (code, signal) => {
    flushStdout.flush();
    flushStderr.flush();
    const uptime = Math.round((Date.now() - current.startedAt) / 1000);
    writeLog(code === 0 ? 'ok' : 'warn', `Игра завершена (код ${code}${signal ? ', сигнал ' + signal : ''}), время работы ${uptime} с`);
    setState({
      status: code === 0 ? 'exited' : 'error',
      code,
      message: code === 0 ? 'Игра закрыта' : `Игра завершилась с кодом ${code}`,
    });
    setWindowVisible(true);
    logStream.end();
    current = null;
  });

  return { ok: true, versionId: built.versionId, java: built.javaInfo.path, logFile };
}

function kill() {
  if (!current) return { ok: false };
  const { child } = current;
  bus.log('game', 'warn', 'Завершаю Minecraft…');
  if (process.platform === 'win32' && child.pid) {
    execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {});
  } else {
    child.kill('SIGTERM');
  }
  return { ok: true };
}

function isRunning() {
  return Boolean(current);
}

module.exports = { play, kill, isRunning, getState, buildLaunch, offlineUuid };

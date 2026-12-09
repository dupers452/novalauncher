'use strict';
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res || res.ok !== true) {
    throw new Error((res && res.error) || 'Неизвестная ошибка');
  }
  return res.data;
}

function on(channel) {
  return (cb) => {
    const listener = (_event, payload) => cb(payload);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  };
}

contextBridge.exposeInMainWorld('api', {
  getState: () => call('state:get'),
  saveConfig: (patch) => call('config:save', patch),
  saveProfile: (profile) => call('profile:save', profile),
  deleteProfile: (id) => call('profile:delete', id),

  manifest: () => call('versions:manifest'),
  installed: () => call('versions:installed'),
  install: (opts) => call('versions:install', opts),
  removeVersion: (opts) => call('versions:delete', opts),

  loaders: (opts) => call('loaders:list', opts),
  installLoader: (opts) => call('loaders:install', opts),

  play: (profileId) => call('game:play', profileId),
  kill: () => call('game:kill'),
  gameState: () => call('game:state'),
  moveGameDir: (targetDir) => call('game:moveDir', { targetDir }),

  detectJava: (force) => call('java:detect', force),
  downloadJava: (opts) => call('java:download', opts),

  pick: (kind) => call('dialog:pick', { kind }),
  skinPreview: (profileId, force) => call('skin:preview', { profileId, force }),
  skinSetFile: (profileId) => call('skin:setFile', { profileId }),
  skinSetNick: (profileId, nick) => call('skin:setNick', { profileId, nick }),
  skinReset: (profileId) => call('skin:reset', { profileId }),

  modsSearch: (opts) => call('mods:search', opts),
  modsVersions: (opts) => call('mods:versions', opts),
  modsInstall: (opts) => call('mods:install', opts),
  modsInstalled: () => call('mods:installed'),
  modsDelete: (opts) => call('mods:delete', opts),
  modsToggle: (opts) => call('mods:toggle', opts),

  openFolder: (target) => call('shell:open', { target }),
  openLog: (file) => call('shell:openLog', { file }),

  window: {
    minimize: () => call('window:minimize'),
    maximize: () => call('window:maximize'),
    close: () => call('window:close'),
  },

  onLog: on('log'),
  onProgress: on('progress'),
  onLaunch: on('launch'),
  onWindowShow: on('window:show'),
  onWindowHide: on('window:hide'),
});

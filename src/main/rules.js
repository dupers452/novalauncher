'use strict';
const os = require('os');

const CURRENT_FEATURES = {
  is_demo_user: false,
  has_custom_resolution: false,
  has_quick_plays_support: false,
  is_quick_play_singleplayer: false,
  is_quick_play_multiplayer: false,
  is_quick_play_realms: false,
};

function ruleMatches(rule) {
  const { os: ros, features } = rule;
  if (features) {
    for (const [key, value] of Object.entries(features)) {
      if (Boolean(value) !== Boolean(CURRENT_FEATURES[key])) return false;
    }
  }
  if (ros) {
    if (ros.name) {
      const platform = process.platform === 'darwin' ? 'osx' : process.platform === 'win32' ? 'windows' : 'linux';
      if (ros.name !== platform) return false;
    }
    if (ros.arch) {
      const arch = process.arch === 'x64' ? 'x86_64' : process.arch === 'arm64' ? 'arm64' : 'x86';
      if (ros.arch !== arch) return false;
    }
    if (ros.version) {
      try {
        if (!new RegExp(ros.version).test(os.release())) return false;
      } catch {
        return false;
      }
    }
  }
  return true;
}

function rulesAllow(rules) {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  let allow = false;
  for (const rule of rules) {
    if (ruleMatches(rule)) allow = rule.action === 'allow';
  }
  return allow;
}

function nativesClassifier(lib) {
  if (!lib.natives) return null;
  const entry = lib.natives.windows || lib.natives[process.platform === 'darwin' ? 'osx' : 'linux'];
  if (!entry) return null;
  return entry.replace('${arch}', process.arch === 'x64' ? '64' : '32');
}

module.exports = { rulesAllow, ruleMatches, nativesClassifier, CURRENT_FEATURES };

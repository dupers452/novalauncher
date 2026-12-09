'use strict';
const path = require('path');
const os = require('os');
const fs = require('fs');
const { app } = require('electron');

function dataDir() {
  return app.getPath('userData');
}

function configPath() {
  return path.join(dataDir(), 'config.json');
}

function skinsDir() {
  return path.join(dataDir(), 'skins');
}

function metaDir() {
  return path.join(dataDir(), 'meta');
}

function nativesCacheDir() {
  return path.join(dataDir(), 'natives');
}

function javaDir() {
  return path.join(dataDir(), 'java');
}

function logsDir() {
  return path.join(dataDir(), 'logs');
}

function defaultGameDir() {
  return path.join(app.getPath('appData'), '.minecraft');
}

function homeDir() {
  return os.homedir();
}

module.exports = {
  dataDir,
  configPath,
  skinsDir,
  metaDir,
  nativesCacheDir,
  javaDir,
  logsDir,
  defaultGameDir,
  homeDir,
};

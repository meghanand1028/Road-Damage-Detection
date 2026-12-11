const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function blockRootDir(dirName) {
  const fullPath = path.resolve(__dirname, dirName);
  return new RegExp(`^${escapeRegex(fullPath)}(?:[/\\\\].*)?$`);
}

const existingBlockList = Array.isArray(config.resolver.blockList)
  ? config.resolver.blockList
  : config.resolver.blockList
  ? [config.resolver.blockList]
  : [];

// Only block top-level project folders, never nested node_modules/**/dist folders
config.resolver.blockList = [
  ...existingBlockList,
  blockRootDir('model info and model in binary formate'),
  blockRootDir('dist'),
];

module.exports = config;

"use strict";
// Leaf module: no outgoing imports; reserved for future persistent store (e.g. .wavi/store.json). Not currently used.
var fs = require("fs");
var path = require("path");

var storeDir = ".wavi";
var storeFile = "store.json";

function getStorePath(websiteFolder) {
  return path.join(websiteFolder, storeDir, storeFile);
}

function loadStore(websiteFolder) {
  var storePath = getStorePath(websiteFolder);
  try {
    var data = fs.readFileSync(storePath, "utf8");
    return JSON.parse(data);
  } catch (e) {
    return null;
  }
}

function saveStore(websiteFolder, payload) {
  var dir = path.join(websiteFolder, storeDir);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {}
  var storePath = getStorePath(websiteFolder);
  fs.writeFileSync(storePath, JSON.stringify(payload, null, 2), "utf8");
}

module.exports = {
  getStorePath: getStorePath,
  loadStore: loadStore,
  saveStore: saveStore
};


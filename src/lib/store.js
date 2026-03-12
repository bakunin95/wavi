"use strict";
var fs = require("fs");
var path = require("path");

var STORE_DIR = ".wavi";
var STORE_FILE = "store.json";

function getStorePath(websiteFolder) {
  return path.join(websiteFolder, STORE_DIR, STORE_FILE);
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
  var dir = path.join(websiteFolder, STORE_DIR);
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


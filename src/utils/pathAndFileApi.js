"use strict";
var pathAndFile = require("./pathAndFile");
module.exports = {
  read: pathAndFile.read,
  writefile: pathAndFile.writefile,
  read_node: pathAndFile.read_node,
  correctPathSync: pathAndFile.correctPathSync,
  normalizePathForMatch: pathAndFile.normalizePathForMatch,
  normalize: pathAndFile.normalize,
  append: pathAndFile.append
};

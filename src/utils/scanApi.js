"use strict";
var scan = require("./scan");
module.exports = {
  scanFiles: function (websiteFolder, filter) {
    return new Promise(function (resolve, reject) {
      scan(websiteFolder, filter, false, function (err, fileList) {
        if (err) reject(err);
        else resolve(fileList);
      });
    });
  },
  scanFilesWithTree: function (websiteFolder, options) {
    return scan.scanFilesWithTree(websiteFolder, options || { extensions: ["js", "ts", "tsx", "html", "css"], excludeDirs: ["node_modules"], includeNodeModules: false });
  }
};

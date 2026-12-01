"use strict";
var mediator = require("./lib/analyzerMediator");

module.exports = {
  analyze: mediator.analyze,
  onerror: mediator.onerror,
  identifyFiles: mediator.identifyFiles
};

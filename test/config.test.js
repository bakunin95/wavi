"use strict";
var assert = require("assert");
var path = require("path");

var config = require("../src/lib/config");

describe("config.loadConfig", function () {
  it("returns defaults when no config file exists", function () {
    var websiteFolder = path.resolve(__dirname, "..");
    var cfg = config.loadConfig(websiteFolder, "__non_existent_wavi_config__.json");
    assert.ok(Array.isArray(cfg.extensions));
    assert.ok(Array.isArray(cfg.excludeDirs));
    assert.strictEqual(typeof cfg.includeNodeModules, "boolean");
  });
});


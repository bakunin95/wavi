"use strict";
// TypeScript declarations are part of the model: interfaces, enums, type aliases, and class member visibility.
var assert = require("assert");
var cp = require("child_process");
var fs = require("fs");
var os = require("os");
var path = require("path");

var BIN = path.resolve(__dirname, "..", "bin", "wavi");

describe("TypeScript declarations", function () {
  this.timeout(60000);

  it("records interfaces, enums, type aliases and class visibility", function () {
    var root = fs.mkdtempSync(path.join(os.tmpdir(), "wavi-ts-"));
    var site = path.join(root, "site");
    fs.mkdirSync(site);
    fs.writeFileSync(path.join(site, "types.ts"),
      "export interface User { id: number; save(x: string): boolean; }\n" +
      "export enum Color { Red, Green }\n" +
      "export type Id = string;\n" +
      "export class Svc { private cache: number = 1; protected run(): void {} }\n");
    var out = path.join(root, "out", "architecture.mmd");
    var result = cp.spawnSync(process.execPath, [BIN, site, out, "--no-cache", "--no-svg", "--text"], { encoding: "utf8" });
    assert.strictEqual(result.status, 0, result.stderr);
    var txt = fs.readFileSync(path.join(root, "out", "architecture.txt"), "utf8");
    assert.ok(txt.indexOf("class User") !== -1, txt);
    assert.ok(txt.indexOf("+id : number") !== -1, txt);
    assert.ok(txt.indexOf("class Color") !== -1 && txt.indexOf("+Green") !== -1, txt);
    assert.ok(txt.indexOf("class Id") !== -1, txt);
    assert.ok(txt.indexOf("-cache : number") !== -1, txt);
    assert.ok(txt.indexOf("#run()") !== -1, txt);
    var mmd = fs.readFileSync(out, "utf8");
    assert.ok(mmd.indexOf("«INTERFACE»") !== -1, mmd);
    assert.ok(mmd.indexOf("«ENUM»") !== -1, mmd);
  });
});

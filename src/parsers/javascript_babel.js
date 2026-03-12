"use strict";
var fs = require("fs");
var path = require("path");
var _ = require("underscore")._;
var db = require("../lib/database");
var utils = require("../utils/utils");
var parsersHelper = require("../utils/parsersHelper");

var babelParser = require("@babel/parser");
var traverse = require("@babel/traverse").default;

var instance = null;

class JavascriptBabel {
  constructor() {
    if (!instance) instance = this;
    return instance;
  }

  operation(filePath) {
    return new Promise(function (resolve) {
      fs.readFile(filePath, "utf8", function (err, code) {
        if (err) {
          console.log("err", err);
          return resolve();
        }
        try {
          var ast = babelParser.parse(code, {
            sourceType: "module",
            plugins: [
              "jsx",
              "typescript",
              "decorators-legacy",
              "classProperties",
              "classPrivateProperties",
              "classPrivateMethods",
              "dynamicImport"
            ]
          });
          instance.findJsElements(filePath, ast);
        } catch (e) {
          db.addWarning("JS parse error in " + filePath + ": " + (e && e.message ? e.message : ""));
        }
        resolve();
      });
    });
  }

  findJsElements(filePath, ast) {
    var identifiedFiles = db.getIdentifiedFiles() || [];
    var normalizedPath = utils.normalizePathForMatch(filePath);
    var fileInfo = _.findWhere(identifiedFiles, { name: normalizedPath });
    if (!fileInfo) return;
    var fileClassId = fileInfo.id;

    // Track a simple stack of scopes; root is the file.
    var scopeStack = [fileClassId];

    function currentClassId() {
      return scopeStack[scopeStack.length - 1];
    }

    function addImportRelation(sourceLiteral) {
      if (!sourceLiteral || typeof sourceLiteral.value !== "string") return;
      var correctedPath = utils.normalizePathForMatch(utils.correctPathSync(sourceLiteral.value, filePath, ".js"), filePath);
      var candidate = _.findWhere(identifiedFiles, { name: correctedPath });
      if (candidate) {
        db.addRelations({ from: fileClassId, to: candidate.id, relationship: "jsImport", cluster: true });
      }
    }

    traverse(ast, {
      ImportDeclaration: function (pathNode) {
        addImportRelation(pathNode.node.source);
      },
      ExportNamedDeclaration: function (pathNode) {
        if (pathNode.node.source) {
          addImportRelation(pathNode.node.source);
        }
      },
      ExportAllDeclaration: function (pathNode) {
        if (pathNode.node.source) {
          addImportRelation(pathNode.node.source);
        }
      },
      CallExpression: function (pathNode) {
        // dynamic import()
        if (pathNode.node.callee.type === "Import" && pathNode.node.arguments && pathNode.node.arguments.length > 0) {
          var arg = pathNode.node.arguments[0];
          if (arg.type === "StringLiteral") {
            addImportRelation({ value: arg.value });
          }
        }
      },
      FunctionDeclaration: {
        enter: function (pathNode) {
          var node = pathNode.node;
          var name = node.id && node.id.name ? node.id.name : "anonymous";
          var params = (node.params || []).map(function (p) {
            return p.name || "";
          }).filter(Boolean).join(",");
          var classId = db.addClass({
            name: name + "(" + parsersHelper.removeSpecialChar(params) + ")",
            fill: "lightblue",
            type: "function",
            file: filePath,
            cluster: fileInfo.cluster
          });
          db.addRelations({ from: currentClassId(), to: classId, relationship: "composition" });
          scopeStack.push(classId);
        },
        exit: function () {
          scopeStack.pop();
        }
      },
      ArrowFunctionExpression: {
        enter: function (pathNode) {
          var node = pathNode.node;
          var params = (node.params || []).map(function (p) {
            return p.name || "";
          }).filter(Boolean).join(",");
          var classId = db.addClass({
            name: "arrow(" + parsersHelper.removeSpecialChar(params) + ")",
            fill: "khaki",
            type: "function",
            file: filePath,
            cluster: fileInfo.cluster
          });
          db.addRelations({ from: currentClassId(), to: classId, relationship: "composition" });
          scopeStack.push(classId);
        },
        exit: function () {
          scopeStack.pop();
        }
      },
      ClassDeclaration: {
        enter: function (pathNode) {
          var node = pathNode.node;
          var name = node.id && node.id.name ? node.id.name : "anonymous";
          var classId = db.addClass({
            name: name,
            fill: "lavender",
            type: "class",
            file: filePath,
            cluster: fileInfo.cluster
          });
          db.addRelations({ from: currentClassId(), to: classId, relationship: "composition" });
          scopeStack.push(classId);
        },
        exit: function () {
          scopeStack.pop();
        }
      },
      VariableDeclarator: function (pathNode) {
        var node = pathNode.node;
        if (node.id && node.id.type === "Identifier") {
          var name = node.id.name;
          db.addProperty(currentClassId(), { name: name, value: "", type: "", visibility: "+" });
        }
      },
      AssignmentExpression: function (pathNode) {
        var node = pathNode.node;
        if (node.left && node.left.type === "MemberExpression") {
          var left = node.left;
          var fullName = "";
          // simple stringify for exports patterns
          if (left.object.type === "Identifier" && left.object.name === "module" && left.property && left.property.name === "exports") {
            fullName = "module.exports";
          } else if (left.object.type === "Identifier" && left.object.name === "exports" && left.property && left.property.name) {
            fullName = "exports." + left.property.name;
          }
          if (fullName) {
            db.addProperty(currentClassId(), { name: fullName, value: "", type: "", visibility: "+" });
          }
        }
      }
    });
  }
}

module.exports = new JavascriptBabel();


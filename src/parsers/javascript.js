var path = require("path");
var utils = require("../utils/utils");
var _ = require("underscore")._;
var db = require("../lib/database");
var parsersHelper = require("../utils/parsersHelper");
var importExtractor = require("./javascript/importExtractor");
var parseJs = require("../lib/parseJs");
var astWalk = require("../lib/astWalk");

function safeParse(pathStr, code, filePath) {
  try {
    return parseJs.parseProgram(code, filePath);
  } catch (e) {
    db.addWarning(
      "JS parse error in " +
        pathStr +
        ": " +
        (e && e.message ? e.message : String(e))
    );
    return null;
  }
}

function isRequireCall(node) {
  if (!node) return false;
  if (node.type === "MemberExpression") return isRequireCall(node.object);
  return node.type === "CallExpression" && node.callee && node.callee.type === "Identifier" && node.callee.name === "require";
}

function analyze(pathStr, ast) {
  const identifiedFiles = db.getIdentifiedFiles() || [];
  const normalizedPath = utils.normalizePathForMatch(pathStr);
  const fileInfo = _.findWhere(identifiedFiles, { name: normalizedPath });
  if (!fileInfo) return;
  const fileClassId = fileInfo.id;
  const addImportRelation = importExtractor.createImportAdder(identifiedFiles, pathStr, fileClassId, db, utils);

  astWalk.simple(ast, {
    ImportDeclaration(node) {
      if (node.source && typeof node.source.value === "string") {
        addImportRelation(node.source.value);
      }
    },
    ExportAllDeclaration(node) {
      if (node.source && typeof node.source.value === "string") {
        addImportRelation(node.source.value);
      }
    },
    // export { default as after } from "./after.js" (barrel files re-export every module)
    ExportNamedDeclaration(node) {
      if (node.source && typeof node.source.value === "string") {
        addImportRelation(node.source.value);
      }
    },
    ImportExpression(node) {
      // Dynamic import("x")
      if (node.source && node.source.type === "Literal" && typeof node.source.value === "string") {
        addImportRelation(node.source.value);
      }
    },
    CallExpression(node) {
      if (!node.callee || node.callee.type !== "Identifier" || !node.arguments || node.arguments.length === 0) return;
      var name = node.callee.name;
      // CommonJS require("x")
      if (name === "require" && node.arguments.length === 1 && node.arguments[0].type === "Literal" && typeof node.arguments[0].value === "string") {
        addImportRelation(node.arguments[0].value);
        return;
      }
      // AMD define(["a", "b"], fn) and require(["a"], fn)
      if ((name === "define" || name === "require") && node.arguments[0].type === "ArrayExpression") {
        node.arguments[0].elements.forEach(function (el) {
          if (el && el.type === "Literal" && typeof el.value === "string") addImportRelation(el.value);
        });
      }
    },
    ClassDeclaration(node) {
      if (!node.id || !node.id.name) return;
      const classId = db.addClass({
        name: node.id.name,
        fill: "lavender",
        type: "class",
        file: pathStr,
        cluster: fileInfo.cluster
      });
      db.addRelations({
        from: fileClassId,
        to: classId,
        relationship: "composition"
      });
      const body = node.body && node.body.body;
      if (Array.isArray(body)) {
        body.forEach(function (member) {
          if (member.type === "MethodDefinition" && member.key && member.value) {
            const name = member.key.type === "Identifier" ? member.key.name : (member.key.value != null ? String(member.key.value) : "");
            if (name) {
              const params = parsersHelper.getParams(member.value.params || []);
              db.addMethod(classId, {
                name: name,
                value: params,
                type: "",
                visibility: "+"
              });
            }
          }
        });
      }
    },
    FunctionDeclaration(node) {
      if (!node.id || !node.id.name) return;
      const params = parsersHelper.getParams(node.params || []);
      db.addMethod(fileClassId, {
        name: node.id.name,
        value: params,
        type: "",
        visibility: "+"
      });
    }
  });

  // Module-scope variables only (a walk over every node would also count locals inside functions).
  // `var x = require(...)` is a dependency, already counted as an import, so it is not state.
  ast.body.forEach(function (stmt) {
    var decl = stmt.type === "ExportNamedDeclaration" && stmt.declaration ? stmt.declaration : stmt;
    if (decl.type !== "VariableDeclaration") return;
    decl.declarations.forEach(function (d) {
      if (isRequireCall(d.init)) return;
      if (d.id && d.id.type === "Identifier") {
        db.addProperty(fileClassId, {
          name: d.id.name,
          value: "",
          type: "",
          visibility: "+"
        });
      }
    });
  });
}

async function parse(filePath) {
  try {
    const [pathStr, code] = await utils.read(filePath);
    const ast = safeParse(pathStr, code, filePath);
    if (!ast) return;
    analyze(pathStr, ast);
  } catch (err) {
    db.addWarning(
      "JS parse error in " +
        filePath +
        ": " +
        (err && err.message ? err.message : String(err))
    );
  }
}

module.exports = { parse: parse };

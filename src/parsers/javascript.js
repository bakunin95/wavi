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
    CallExpression(node) {
      if (
        node.callee &&
        node.callee.type === "Identifier" &&
        node.callee.name === "require" &&
        node.arguments &&
        node.arguments.length === 1 &&
        node.arguments[0].type === "Literal" &&
        typeof node.arguments[0].value === "string"
      ) {
        addImportRelation(node.arguments[0].value);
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
                visibility: "public"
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
        visibility: "public"
      });
    },
    VariableDeclaration(node) {
      node.declarations.forEach(function (decl) {
        if (decl.id && decl.id.type === "Identifier") {
          const name = decl.id.name;
          db.addProperty(fileClassId, {
            name: name,
            value: "",
            type: "",
            visibility: "+"
          });
        }
      });
    }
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

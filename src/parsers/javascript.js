var path = require("path");
var utils = require("../utils/utils");
var _ = require("underscore")._;
var db = require("../lib/database");
var parsersHelper = require("../utils/parsersHelper");
var importExtractor = require("./javascript/importExtractor");
var acorn = require("acorn");
var acornWalk = require("acorn-walk");

function isTypeScript(filePath) {
  var ext = path.extname(filePath || "").toLowerCase();
  return ext === ".ts" || ext === ".tsx";
}

function stripTypeScript(code, filePath) {
  try {
    var sucrase = require("sucrase");
    var ext = path.extname(filePath || "").toLowerCase();
    var transforms = ext === ".tsx" ? ["typescript", "jsx"] : ["typescript"];
    var out = sucrase.transform(code, {
      transforms: transforms,
      enableLegacyTypeScriptModuleInterop: true
    });
    return out.code;
  } catch (e) {
    return null;
  }
}

function safeParse(pathStr, code) {
  try {
    return acorn.parse(code, {
      ecmaVersion: "latest",
      sourceType: "module",
      locations: false
    });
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

  acornWalk.simple(ast, {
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
    let codeToParse = code;
    if (isTypeScript(filePath)) {
      codeToParse = stripTypeScript(code, filePath);
      if (!codeToParse) {
        db.addWarning("TypeScript strip failed in " + filePath + ", skipping.");
        return;
      }
    }
    const ast = safeParse(pathStr, codeToParse);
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

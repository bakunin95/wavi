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

/** Visibility symbol for a TypeScript accessibility modifier. */
function visibilityOf(accessibility) {
  if (accessibility === "private") return "-";
  if (accessibility === "protected") return "#";
  return "+";
}

/** Readable type for a TypeScript type annotation (keywords and simple references); "" when unknown. */
function typeNameOf(annotation) {
  var node = annotation && annotation.type === "TSTypeAnnotation" ? annotation.typeAnnotation : annotation;
  if (!node) return "";
  var keywords = {
    TSStringKeyword: "string", TSNumberKeyword: "number", TSBooleanKeyword: "boolean", TSVoidKeyword: "void",
    TSAnyKeyword: "any", TSUnknownKeyword: "unknown", TSNullKeyword: "null", TSUndefinedKeyword: "undefined",
    TSNeverKeyword: "never", TSBigIntKeyword: "bigint", TSSymbolKeyword: "symbol", TSObjectKeyword: "object"
  };
  if (keywords[node.type]) return keywords[node.type];
  if (node.type === "TSTypeReference" && node.typeName) {
    return node.typeName.name || (node.typeName.right && node.typeName.right.name) || "";
  }
  if (node.type === "TSArrayType") return typeNameOf(node.elementType) + "[]";
  return "";
}

function keyNameOf(key) {
  if (!key) return "";
  if (key.type === "Identifier") return key.name;
  return key.value != null ? String(key.value) : "";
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
    TSInterfaceDeclaration(node) {
      if (!node.id || !node.id.name) return;
      const interfaceId = db.addClass({
        name: node.id.name,
        fill: "honeydew",
        type: "interface",
        file: pathStr,
        cluster: fileInfo.cluster
      });
      db.addRelations({ from: fileClassId, to: interfaceId, relationship: "composition" });
      const members = (node.body && node.body.body) || [];
      members.forEach(function (member) {
        if (member.type === "TSPropertySignature" && member.key) {
          const name = keyNameOf(member.key);
          if (name) db.addProperty(interfaceId, { name: name, value: "", type: typeNameOf(member.typeAnnotation), visibility: "+" });
        } else if (member.type === "TSMethodSignature" && member.key) {
          const name = keyNameOf(member.key);
          if (name) db.addMethod(interfaceId, { name: name, value: parsersHelper.getParams(member.params || []), type: typeNameOf(member.returnType), visibility: "+" });
        }
      });
    },
    TSEnumDeclaration(node) {
      if (!node.id || !node.id.name) return;
      const enumId = db.addClass({
        name: node.id.name,
        fill: "mistyrose",
        type: "enum",
        file: pathStr,
        cluster: fileInfo.cluster
      });
      db.addRelations({ from: fileClassId, to: enumId, relationship: "composition" });
      const list = (node.body && node.body.members) || node.members || [];
      list.forEach(function (member) {
        const name = keyNameOf(member.id);
        if (name) db.addProperty(enumId, { name: name, value: "", type: "", visibility: "+" });
      });
    },
    TSTypeAliasDeclaration(node) {
      if (!node.id || !node.id.name) return;
      const aliasId = db.addClass({
        name: node.id.name,
        fill: "aliceblue",
        type: "type",
        file: pathStr,
        cluster: fileInfo.cluster
      });
      db.addRelations({ from: fileClassId, to: aliasId, relationship: "composition" });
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
            const name = keyNameOf(member.key);
            if (name) {
              const params = parsersHelper.getParams(member.value.params || []);
              db.addMethod(classId, {
                name: name,
                value: params,
                type: typeNameOf(member.value.returnType),
                visibility: visibilityOf(member.accessibility)
              });
            }
          } else if (member.type === "PropertyDefinition" && member.key) {
            const name = keyNameOf(member.key);
            if (name) {
              db.addProperty(classId, {
                name: name,
                value: "",
                type: typeNameOf(member.typeAnnotation),
                visibility: visibilityOf(member.accessibility)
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

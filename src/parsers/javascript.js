
var utils = require("../utils/utils");
var _ = require("underscore")._;
var db = require("../lib/database");
var parsersHelper = require("../utils/parsersHelper");
var acorn = require("acorn");
var acornWalk = require("acorn-walk");

let instance = null;

class JavascriptParser {
  constructor() {
    if (!instance) {
      instance = this;
    }
    return instance;
  }

  async parse(filePath) {
    try {
      const [pathStr, code] = await utils.read(filePath);
      const ast = this.safeParse(pathStr, code);
      if (!ast) return;
      await this.analyze(pathStr, ast);
    } catch (err) {
      db.addWarning(
        "JS parse error in " +
          filePath +
          ": " +
          (err && err.message ? err.message : String(err))
      );
    }
  }

  safeParse(pathStr, code) {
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

  async analyze(pathStr, ast) {
    const identifiedFiles = db.getIdentifiedFiles() || [];
    const normalizedPath = utils.normalizePathForMatch(pathStr);
    const fileInfo = _.findWhere(identifiedFiles, { name: normalizedPath });
    if (!fileInfo) {
      return;
    }
    const fileClassId = fileInfo.id;

    const addImportRelation = (rawSource) => {
      if (!rawSource || typeof rawSource !== "string") return;
      const correctedPath = utils.normalizePathForMatch(
        utils.correctPathSync(rawSource, pathStr, ".js"),
        pathStr
      );
      const candidate = _.findWhere(identifiedFiles, { name: correctedPath });
      if (candidate && candidate.id !== fileClassId) {
        db.addRelations({
          from: fileClassId,
          to: candidate.id,
          relationship: "jsImport",
          cluster: true
        });
      }
    };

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
}

module.exports = new JavascriptParser();
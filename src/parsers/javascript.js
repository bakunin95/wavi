var path = require("path");
var utils = require("../utils/utils");
var _ = require("underscore")._;
var db = require("../lib/database");
var canonical = require("../lib/canonical");
var parsersHelper = require("../utils/parsersHelper");
var importExtractor = require("./javascript/importExtractor");
var capabilitiesReader = require("./javascript/capabilities");
var parseJs = require("../lib/parseJs");
var astWalk = require("../lib/astWalk");

function safeParse(pathStr, code, filePath) {
  try {
    return parseJs.parseProgram(code, filePath, { locations: true });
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

/** Names bound by a destructuring pattern (`const { a, b: c } = x`). */
function patternNames(pattern, out) {
  out = out || [];
  if (!pattern) return out;
  if (pattern.type === "Identifier") {
    out.push(pattern.name);
  } else if (pattern.type === "ObjectPattern") {
    (pattern.properties || []).forEach(function (prop) {
      patternNames(prop.value || prop.argument || prop.key, out);
    });
  } else if (pattern.type === "ArrayPattern") {
    (pattern.elements || []).forEach(function (element) { patternNames(element, out); });
  } else if (pattern.type === "RestElement") {
    patternNames(pattern.argument, out);
  } else if (pattern.type === "AssignmentPattern") {
    patternNames(pattern.left, out);
  }
  return out;
}

/**
 * A module-level object literal is a real unit: `const api = { get(), post() }`.
 * Draw it as a class with its members instead of an opaque property.
 */
function addObjectClass(name, expression, pathStr, fileInfo, fileClassId) {
  var objectId = db.addClass({
    name: name,
    fill: "lavender",
    type: "object",
    file: pathStr,
    cluster: fileInfo.cluster
  });
  db.addRelations({ from: fileClassId, to: objectId, relationship: "composition" });
  var members = (expression.properties || []);
  members.forEach(function (prop) {
    if (!prop || prop.type !== "Property") return;
    var memberName = keyNameOf(prop.key);
    if (!memberName) return;
    var value = prop.value;
    if (value && (value.type === "FunctionExpression" || value.type === "ArrowFunctionExpression")) {
      db.addMethod(objectId, {
        name: memberName,
        value: parsersHelper.getParams(value.params || []),
        type: "",
        visibility: "+"
      });
    } else {
      var literal = value && value.type === "Literal" ? String(value.value) : "";
      db.addProperty(objectId, { name: memberName, value: literal, type: "", visibility: "+" });
    }
  });
  db.addCapability(fileClassId, {
    kind: "object",
    name: name,
    detail: members.length + " member" + (members.length === 1 ? "" : "s")
  });
}

/** Members of a class body: methods with their parameters, fields with their type. */
function addClassMembers(classId, body) {
  if (!Array.isArray(body)) return;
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

/** `module.exports` or `exports` as an assignment target. */
function isExportsTarget(node) {
  if (!node) return false;
  if (node.type === "Identifier") return node.name === "exports";
  if (node.type !== "MemberExpression" || !node.object || !node.property) return false;
  if (node.object.type !== "Identifier" || node.object.name !== "module") return false;
  return (node.property.type === "Identifier" && node.property.name === "exports") ||
    (node.property.type === "Literal" && node.property.value === "exports");
}

/** True when the file class already lists a method with this name. Methods are stored as strings like "+name(params)". */
function hasMethod(fileClassId, name) {
  var cls = db.getClass(fileClassId);
  if (!cls || !cls.methods) return false;
  return cls.methods.some(function (m) {
    var s = String(m);
    var stripped = (s.charAt(0) === "+" || s.charAt(0) === "-" || s.charAt(0) === "#") ? s.slice(1) : s;
    return stripped === name || stripped.indexOf(name + "(") === 0;
  });
}

/** One exported member on the file class: a function becomes a method, anything else a property. */
function addExportMember(fileClassId, name, value) {
  // A re-export of a function defined in the same file (module.exports = { foo },
  // where function foo() is already a method) must not add a duplicate "+foo" property.
  if (!name || hasMethod(fileClassId, name)) return;
  if (value && (value.type === "FunctionExpression" || value.type === "ArrowFunctionExpression")) {
    db.addMethod(fileClassId, {
      name: name,
      value: parsersHelper.getParams(value.params || []),
      type: "",
      visibility: "+"
    });
  } else {
    db.addProperty(fileClassId, {
      name: name,
      value: value && value.type === "Literal" ? String(value.value) : "",
      type: "",
      visibility: "+"
    });
  }
}

function analyze(pathStr, ast) {
  const identifiedFiles = db.getIdentifiedFiles() || [];
  const normalizedPath = utils.normalizePathForMatch(pathStr);
  const fileInfo = _.findWhere(identifiedFiles, { name: normalizedPath });
  if (!fileInfo) return;
  const fileClassId = fileInfo.id;
  const aliasResolver = typeof db.getAliasResolver === "function" ? db.getAliasResolver() : null;
  const addImportRelation = importExtractor.createImportAdder(identifiedFiles, pathStr, fileClassId, db, utils, aliasResolver);
  const resolveImport = importExtractor.createImportResolver(identifiedFiles, pathStr, utils, aliasResolver);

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
      addClassMembers(classId, node.body && node.body.body);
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
      if (d.id && d.id.type !== "Identifier") {
        // const { a, b } = obj — each bound name is module state.
        patternNames(d.id).forEach(function (name) {
          db.addProperty(fileClassId, { name: name, value: "", type: "", visibility: "+" });
        });
        return;
      }
      if (!d.id || !d.id.name) return;
      if (d.init && d.init.type === "ObjectExpression") {
        addObjectClass(d.id.name, d.init, pathStr, fileInfo, fileClassId);
        return;
      }
      if (d.init && (d.init.type === "FunctionExpression" || d.init.type === "ArrowFunctionExpression")) {
        // const handler = () => {} — a callable unit, not a value.
        db.addMethod(fileClassId, {
          name: d.id.name,
          value: parsersHelper.getParams(d.init.params || []),
          type: "",
          visibility: "+"
        });
        return;
      }
      db.addProperty(fileClassId, {
        name: d.id.name,
        value: d.init && d.init.type === "Literal" ? String(d.init.value) : "",
        type: "",
        visibility: "+"
      });
    });
  });

  // What the file exports is what the file is: `module.exports = function Viz()`,
  // `module.exports = { analyze, version }`, `exports.get = ...`. None of these
  // were ever recorded, so a file whose whole content is its exports rendered an
  // empty class body — the functions existed in the code and never reached the diagram.
  // Only top-level assignments count; assignments inside functions are locals, not members.
  ast.body.forEach(function (stmt) {
    if (stmt.type !== "ExpressionStatement" || !stmt.expression) return;
    var assign = stmt.expression;
    if (assign.type !== "AssignmentExpression" || assign.operator !== "=") return;
    var target = assign.left;
    var value = assign.right;
    if (isExportsTarget(target)) {
      if (isRequireCall(value)) return; // module.exports = require("./x") is an import, not state.
      if (value.type === "FunctionExpression" || value.type === "ArrowFunctionExpression") {
        var fnName = value.id && value.id.name ? value.id.name : "exports";
        if (!hasMethod(fileClassId, fnName)) {
          db.addMethod(fileClassId, {
            name: fnName,
            value: parsersHelper.getParams(value.params || []),
            type: "",
            visibility: "+"
          });
        }
        return;
      }
      if (value.type === "ObjectExpression") {
        (value.properties || []).forEach(function (prop) {
          if (!prop || prop.type !== "Property") return;
          addExportMember(fileClassId, keyNameOf(prop.key), prop.value);
        });
        return;
      }
      if (value.type === "ClassExpression") {
        var className = value.id && value.id.name ? value.id.name : "exports";
        var classId = db.addClass({
          name: className,
          fill: "lavender",
          type: "class",
          file: pathStr,
          cluster: fileInfo.cluster
        });
        db.addRelations({ from: fileClassId, to: classId, relationship: "composition" });
        addClassMembers(classId, value.body && value.body.body);
        return;
      }
      if (value.type === "Identifier") {
        if (!hasMethod(fileClassId, value.name)) {
          db.addProperty(fileClassId, { name: value.name, value: "", type: "", visibility: "+" });
        }
        return;
      }
      return; // A bare literal (module.exports = 1) names nothing to show.
    }
    // exports.foo = ... / module.exports.foo = ...
    if (target.type === "MemberExpression" && isExportsTarget(target.object) && target.property) {
      addExportMember(fileClassId, keyNameOf(target.property), value);
    }
  });

  // Behavioural facts: dialogs, network calls, events, storage, routes, components, hooks, exports.
  // collect() documents filePath as the repo-relative path — framework route
  // detection reads the pages//app dir off it — but the pipeline hands the
  // parser absolute paths. Relativize against the analysed folder the
  // mediator set on the store; with no root set (a bare parse) the path
  // passes through unchanged. The import resolver above keeps the absolute
  // path, so this changes only what collect() sees.
  var facts = capabilitiesReader.collect(ast, {
    resolveImport: resolveImport,
    filePath: canonical.relativize(pathStr, db.store && db.store.rootFolder)
  });
  facts.capabilities.forEach(function (capability) {
    db.addCapability(fileClassId, capability);
  });
  facts.renders.forEach(function (render) {
    if (render.targetId === fileClassId) return;
    db.addRelations({
      from: fileClassId,
      to: render.targetId,
      relationship: "renders",
      cluster: true
    });
  });
  var isEsm = ast.body.some(function (stmt) {
    return stmt.type === "ImportDeclaration" || stmt.type.indexOf("Export") === 0;
  });
  db.addCapability(fileClassId, { kind: "module", name: isEsm ? "ES module" : "CommonJS" });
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

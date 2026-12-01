"use strict";
// Leaf module: reads a JS/TS AST and answers "what does this file do?".
// It does not touch the model; the parser applies the facts through db.addCapability() and relations.
// Everything here is static: no execution, no guessing at intent.

var astWalk = require("../../lib/astWalk");

function stringLiteral(node) {
  if (!node) return "";
  if ((node.type === "Literal" || node.type === "StringLiteral") && typeof node.value === "string") return node.value;
  return "";
}

function numberLiteral(node) {
  if (!node) return null;
  if (node.type === "Literal" && typeof node.value === "number") return node.value;
  return null;
}

function lineOf(node) {
  return node && node.loc && node.loc.start ? node.loc.start.line : undefined;
}

/** Dotted name of an expression: localStorage.setItem, document.querySelector, app.get. */
function calleeName(node) {
  if (!node) return "";
  if (node.type === "Identifier") return node.name;
  if (node.type === "ThisExpression") return "this";
  if (node.type === "MemberExpression") {
    var object = calleeName(node.object);
    var property = node.computed ? "" : (node.property && node.property.name ? node.property.name : "");
    if (object && property) return object + "." + property;
    return object || property;
  }
  if (node.type === "ChainExpression") return calleeName(node.expression);
  if (node.type === "CallExpression") return calleeName(node.callee) + "()";
  if (node.type === "NewExpression") return "new " + calleeName(node.callee);
  return "";
}

/** Readable description of an expression used as a target, e.g. `document.querySelector("#save")`. */
function describe(node) {
  if (!node) return "";
  if (node.type === "CallExpression") {
    var callee = calleeName(node.callee);
    var first = stringLiteral(node.arguments && node.arguments[0]);
    return callee + (first ? "(" + first + ")" : "()");
  }
  return calleeName(node);
}

/** Object literal property value by key name, e.g. { method: "POST" }. */
function objectProperty(node, key) {
  if (!node || node.type !== "ObjectExpression" || !node.properties) return null;
  for (var i = 0; i < node.properties.length; i++) {
    var prop = node.properties[i];
    if (!prop || prop.type !== "Property") continue;
    var name = prop.key && (prop.key.name || prop.key.value);
    if (name === key) return prop.value;
  }
  return null;
}

function hasJsx(node) {
  var found = false;
  if (!node) return false;
  astWalk.simple(node, {
    JSXElement: function () { found = true; },
    JSXFragment: function () { found = true; }
  });
  return found;
}

/** Local name of an imported binding -> raw module source. */
function collectImportBindings(ast) {
  var bindings = {};
  astWalk.simple(ast, {
    ImportDeclaration: function (node) {
      var source = node.source && node.source.value;
      if (!source) return;
      (node.specifiers || []).forEach(function (spec) {
        if (spec.local && spec.local.name) bindings[spec.local.name] = source;
      });
    }
  });
  return bindings;
}

function collectExports(ast, capabilities) {
  astWalk.simple(ast, {
    ExportNamedDeclaration: function (node) {
      if (node.declaration) {
        var decl = node.declaration;
        if (decl.type === "VariableDeclaration") {
          (decl.declarations || []).forEach(function (d) {
            if (d.id && d.id.type === "Identifier") capabilities.push({ kind: "export", name: d.id.name });
          });
        } else if (decl.id && decl.id.name) {
          capabilities.push({ kind: "export", name: decl.id.name });
        }
      }
      (node.specifiers || []).forEach(function (spec) {
        var name = spec.exported && (spec.exported.name || spec.exported.value);
        if (name) capabilities.push({ kind: "export", name: name });
      });
    },
    ExportDefaultDeclaration: function (node) {
      var name = "default";
      var decl = node.declaration;
      if (decl && decl.id && decl.id.name) name = decl.id.name;
      else if (decl && decl.type === "Identifier") name = decl.name;
      capabilities.push({ kind: "export", name: name });
    },
    AssignmentExpression: function (node) {
      var left = calleeName(node.left);
      if (left === "module.exports") capabilities.push({ kind: "module", name: "CommonJS", detail: "module.exports" });
      if (left.indexOf("exports.") === 0) capabilities.push({ kind: "export", name: left.slice("exports.".length) });
    }
  });
}

function collectComponents(ast, capabilities) {
  function maybe(name, node) {
    if (name && /^[A-Z]/.test(name) && hasJsx(node)) capabilities.push({ kind: "component", name: name });
  }
  astWalk.simple(ast, {
    FunctionDeclaration: function (node) {
      if (node.id && node.id.name) maybe(node.id.name, node.body);
    },
    VariableDeclarator: function (node) {
      if (!node.id || node.id.type !== "Identifier" || !node.init) return;
      if (node.init.type === "FunctionExpression" || node.init.type === "ArrowFunctionExpression") {
        maybe(node.id.name, node.init.body);
      }
    },
    ClassDeclaration: function (node) {
      if (!node.id || !node.superClass) return;
      var base = calleeName(node.superClass);
      if (base === "React.Component" || base === "Component") capabilities.push({ kind: "component", name: node.id.name });
    }
  });
}

/**
 * Extract behaviour facts from a parsed JS/TS program.
 * @param {Object} ast - ESTree Program produced by parseJs
 * @param {{ resolveImport?: function(string): (number|null) }} options
 * @returns {{ capabilities: Array, renders: Array<{ name: string, targetId: number, line: number }> }}
 */
function collect(ast, options) {
  options = options || {};
  var resolveImport = options.resolveImport || function () { return null; };
  var capabilities = [];
  var renders = [];
  var importBindings = collectImportBindings(ast);

  astWalk.ancestor(ast, {
    CallExpression: function (node) {
      var callee = calleeName(node.callee);
      if (!callee) return;
      var args = node.arguments || [];
      var last = callee.split(".").pop();
      var line = lineOf(node);

      if (callee === "alert" || callee === "confirm" || callee === "prompt") {
        capabilities.push({ kind: "dialog", name: callee, detail: stringLiteral(args[0]), line: line });
        return;
      }

      if (callee === "fetch" || callee === "navigator.sendBeacon") {
        var method = "GET";
        var methodNode = objectProperty(args[1], "method");
        if (methodNode) method = stringLiteral(methodNode).toUpperCase() || method;
        capabilities.push({ kind: "network", name: method, detail: stringLiteral(args[0]), line: line });
        return;
      }

      if (callee === "axios" || /^axios\./.test(callee)) {
        var axiosMethod = last === "axios" ? "GET" : last.toUpperCase();
        capabilities.push({ kind: "network", name: axiosMethod, detail: stringLiteral(args[0]), line: line });
        return;
      }

      if (/^\$\.(ajax|get|post|getJSON|getScript)$/.test(callee)) {
        var jqMethod = last === "ajax" ? "GET" : last.replace(/^get/, "GET ").toUpperCase();
        capabilities.push({ kind: "network", name: jqMethod.split(" ")[0], detail: stringLiteral(args[0]), line: line });
        return;
      }

      if (/\.addEventListener$/.test(callee)) {
        capabilities.push({ kind: "event", name: stringLiteral(args[0]), detail: describe(node.callee.object), line: line });
        return;
      }

      if (callee === "element.on" || /\.on$/.test(callee)) {
        var event = stringLiteral(args[0]);
        if (event) capabilities.push({ kind: "event", name: event, detail: describe(node.callee.object), line: line });
        return;
      }

      if (/^(localStorage|sessionStorage)\./.test(callee)) {
        var root = callee.split(".")[0];
        capabilities.push({ kind: "storage", name: root + "." + last, detail: stringLiteral(args[0]), line: line });
        return;
      }

      if (/^(setTimeout|setInterval|requestAnimationFrame|clearTimeout|clearInterval|cancelAnimationFrame)$/.test(callee)) {
        var delay = numberLiteral(args[1]);
        capabilities.push({ kind: "timer", name: callee, detail: delay !== null ? delay + "ms" : "", line: line });
        return;
      }

      if (/^document\.(querySelector|querySelectorAll|getElementById|getElementsByClassName|getElementsByTagName|createElement)$/.test(callee)) {
        capabilities.push({ kind: "dom", name: last, detail: stringLiteral(args[0]), line: line });
        return;
      }

      if (callee === "window.open" || callee === "location.assign" || callee === "location.replace") {
        capabilities.push({ kind: "navigation", name: last, detail: stringLiteral(args[0] || args[1]), line: line });
        return;
      }

      if (callee === "XMLHttpRequest.open") {
        capabilities.push({ kind: "network", name: stringLiteral(args[0]).toUpperCase() || "GET", detail: stringLiteral(args[1]), line: line });
        return;
      }

      // Express/Fastify/Hono-style route registration: app.get("/users", handler)
      if (/^(app|router|server|api|route)\.(get|post|put|patch|delete|all|use)$/.test(callee) && stringLiteral(args[0]).charAt(0) === "/") {
        capabilities.push({ kind: "route", name: last.toUpperCase() + " " + stringLiteral(args[0]), detail: callee, line: line });
        return;
      }

      if (/^use[A-Z]/.test(last)) {
        capabilities.push({ kind: "hook", name: last, line: line });
      }
    },

    NewExpression: function (node) {
      var name = calleeName(node.callee);
      var line = lineOf(node);
      if (name === "WebSocket" || name === "EventSource") {
        capabilities.push({ kind: "network", name: name, detail: stringLiteral(node.arguments && node.arguments[0]), line: line });
      }
    },

    MemberExpression: function (node) {
      var name = calleeName(node);
      if (/^process\.env\.[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
        capabilities.push({ kind: "env", name: name.slice("process.env.".length), line: lineOf(node) });
      }
    },

    AssignmentExpression: function (node) {
      var left = calleeName(node.left);
      if (left === "location.href" || left === "window.location" || left === "document.location") {
        capabilities.push({ kind: "navigation", name: "location", detail: stringLiteral(node.right), line: lineOf(node) });
      }
      if (left === "document.cookie") {
        capabilities.push({ kind: "storage", name: "cookie", detail: "document.cookie", line: lineOf(node) });
      }
    },

    JSXOpeningElement: function (node) {
      var name = "";
      var target = node.name;
      if (target && target.type === "JSXIdentifier") name = target.name;
      else if (target && target.type === "JSXMemberExpression") name = calleeName(target);
      if (!name || !/^[A-Z]/.test(name)) return;
      var source = importBindings[name];
      var targetId = source ? resolveImport(source) : null;
      if (targetId !== null && targetId !== undefined) {
        renders.push({ name: name, targetId: targetId, line: lineOf(node) });
      }
      capabilities.push({ kind: "render", name: name, detail: source || "local", line: lineOf(node) });
    }
  });

  collectExports(ast, capabilities);
  collectComponents(ast, capabilities);

  return { capabilities: capabilities, renders: renders };
}

module.exports = { collect: collect };

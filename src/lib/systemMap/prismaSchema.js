"use strict";
// Leaf module: parses a Prisma schema (schema.prisma) into models, enums and relations.
// Line-based: the schema language is declarative and regular enough that a small
// hand parser beats a dependency. Everything it returns is static and line-numbered.

function stripComment(line) {
  var idx = line.indexOf("//");
  return idx === -1 ? line : line.slice(0, idx);
}

/** Split a bracket list: "[userId, status]" -> ["userId", "status"]. */
function bracketList(text) {
  var m = /\[([^\]]*)\]/.exec(text || "");
  if (!m) return [];
  return m[1].split(",").map(function (s) { return s.trim(); }).filter(Boolean);
}

function parseRelation(attrs) {
  var m = /@relation\(([^)]*)\)/.exec(attrs || "");
  if (!m) return null;
  var body = m[1];
  var fieldsMatch = /fields\s*:\s*(\[[^\]]*\])/.exec(body);
  var refsMatch = /references\s*:\s*(\[[^\]]*\])/.exec(body);
  return {
    fields: fieldsMatch ? bracketList(fieldsMatch[1]) : [],
    references: refsMatch ? bracketList(refsMatch[1]) : []
  };
}

function parseField(line, lineNo) {
  var parts = line.trim().split(/\s+/);
  if (parts.length < 2) return null;
  var name = parts[0];
  var rawType = parts[1];
  var attrs = parts.slice(2).join(" ");
  var isOptional = rawType.slice(-1) === "?";
  var isList = rawType.slice(-2) === "[]";
  var type = rawType.replace(/\?$/, "").replace(/\[\]$/, "");
  var defMatch = /@default\(([^)]*)\)/.exec(attrs);
  var mapMatch = /@map\("([^"]*)"\)/.exec(attrs);
  return {
    name: name,
    type: type,
    isOptional: isOptional,
    isList: isList,
    isId: /@id\b/.test(attrs),
    isUnique: /@unique\b/.test(attrs),
    defaultValue: defMatch ? defMatch[1] : null,
    map: mapMatch ? mapMatch[1] : null,
    relation: parseRelation(attrs),
    line: lineNo
  };
}

/**
 * Parse a schema.prisma source.
 * @returns {{ provider: string|null, models: Array, enums: Array }}
 * A model: { name, table, fields: [...], indexes: [{ fields }], line }.
 * An enum: { name, values: [...], line }.
 */
function parseSchema(text) {
  var provider = null;
  var models = [];
  var enums = [];
  var current = null; // { kind: "model"|"enum"|"other", item }
  var lines = String(text || "").split(/\r?\n/);
  lines.forEach(function (raw, idx) {
    var lineNo = idx + 1;
    var line = stripComment(raw).trim();
    if (!line) return;
    if (current) {
      if (line === "}") {
        current = null;
        return;
      }
      if (current.kind === "other") {
        var providerMatch = /provider\s*=\s*"([^"]*)"/.exec(line);
        if (providerMatch) provider = providerMatch[1];
        return;
      }
      if (current.kind === "model") {
        var idxMatch = /^@@index\((.*)\)/.exec(line);
        if (idxMatch) {
          current.item.indexes.push({ fields: bracketList(idxMatch[1]) });
          return;
        }
        var mapMatch = /^@@map\("([^"]*)"\)/.exec(line);
        if (mapMatch) {
          current.item.table = mapMatch[1];
          return;
        }
        if (/^@@(unique|id)\b/.test(line)) return; // table-level constraints: noted, not modelled
        var field = parseField(line, lineNo);
        if (field) current.item.fields.push(field);
      } else if (current.kind === "enum") {
        var value = line.split(/\s+/)[0];
        if (value && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) current.item.values.push(value);
      }
      return;
    }
    var modelMatch = /^model\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/.exec(line);
    if (modelMatch) {
      var model = { name: modelMatch[1], table: modelMatch[1], fields: [], indexes: [], line: lineNo };
      models.push(model);
      current = { kind: "model", item: model };
      return;
    }
    var enumMatch = /^enum\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/.exec(line);
    if (enumMatch) {
      var en = { name: enumMatch[1], values: [], line: lineNo };
      enums.push(en);
      current = { kind: "enum", item: en };
      return;
    }
    var dsMatch = /^datasource\s+\w+\s*\{/.exec(line);
    if (dsMatch) {
      current = { kind: "other", item: null };
      return;
    }
    if (/^generator\s+\w+\s*\{/.exec(line)) {
      current = { kind: "other", item: null };
      return;
    }
  });
  return { provider: provider, models: models, enums: enums };
}

/** Model for a Prisma client accessor (prisma.order -> model Order), case-insensitive. */
function modelForAccessor(models, accessor) {
  var lower = String(accessor || "").toLowerCase();
  for (var i = 0; i < models.length; i++) {
    if (models[i].name.toLowerCase() === lower) return models[i];
  }
  return null;
}

/** Fields of a model that are relations (their type is another model). */
function relationFields(model, models) {
  var names = {};
  models.forEach(function (m) { names[m.name] = true; });
  return (model.fields || []).filter(function (f) { return names[f.type]; });
}

/**
 * ER edges between models, from @relation fields.
 * Each edge: { from (one side), to (many side), label, fromLine, toLine }.
 * The "one" side is the model whose back-relation field is a list.
 */
function erEdges(models) {
  var edges = [];
  var byName = {};
  models.forEach(function (m) { byName[m.name] = m; });
  models.forEach(function (model) {
    relationFields(model, models).forEach(function (field) {
      var other = byName[field.type];
      if (!other) return;
      var back = (other.fields || []).filter(function (f) { return f.type === model.name; })[0];
      // The side holding the single object is the "many" side; the list side is "one".
      // A self-relation has no back field: keep the single side as "many" and the other as "one".
      var manySide = model;
      var oneSide = other;
      var label = back ? back.name : field.name;
      if (field.isList) {
        manySide = other;
        oneSide = model;
        label = field.name;
      }
      edges.push({ from: oneSide.name, to: manySide.name, label: label, fromLine: (back && back.line) || other.line, toLine: field.line });
    });
  });
  // A pair of models can declare the relation twice (both directions); keep one edge per pair+label.
  var seen = {};
  return edges.filter(function (e) {
    var key = e.from + "\u0000" + e.to + "\u0000" + e.label;
    if (seen[key]) return false;
    seen[key] = true;
    return true;
  });
}

module.exports = {
  parseSchema: parseSchema,
  modelForAccessor: modelForAccessor,
  relationFields: relationFields,
  erEdges: erEdges
};

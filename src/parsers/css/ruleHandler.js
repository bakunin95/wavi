"use strict";
// Leaf module: no outgoing imports; handles CSS rules (media/selector) for the CSS parser.
var _ = require("underscore")._;

/**
 * Handle a single CSS rule: media or selectors. Mutates model via db.
 */
function handleRule(rule, parentFile, parentNode, db, utils) {
  if (!rule) return;

  if (rule.type === "media" && rule.rules && rule.rules.length > 0) {
    handleMedia(rule, parentFile, parentNode, db);
    return;
  }

  if (rule.selectors && !_.isUndefined(rule.selectors)) {
    handleSelector(rule, parentFile, parentNode, db, utils);
  }
}

function handleMedia(rule, parentFile, parentNode, db) {
  var mediaName = "@media " + (rule.media || "");
  var mediaClassId = db.addClass({
    name: mediaName,
    fill: "palegreen",
    type: "media",
    file: parentFile.name,
    cluster: parentFile.cluster
  });
  db.addRelations({
    from: parentNode.key,
    to: mediaClassId,
    relationship: "composition"
  });
  var mediaNode = {
    key: mediaClassId,
    name: parentFile.name,
    cluster: parentFile.cluster
  };
  for (var i = 0; i < rule.rules.length; i++) {
    handleRule(rule.rules[i], parentFile, mediaNode, db, utils);
  }
}

function handleSelector(rule, parentFile, parentNode, db, utils) {
  var selectorText = rule.selectors
    .map(function (s) {
      return s && typeof s === "string" ? s.trim() : "";
    })
    .filter(Boolean)
    .join(", ");
  if (!selectorText) return;

  var name = utils.escapeHTML(selectorText);
  var value = (rule.declarations ? rule.declarations.length : 0) + " props";
  var classId = db.addClass({
    name: name,
    fill: "palegreen",
    type: "css",
    file: parentFile.name,
    cluster: parentFile.cluster
  });
  db.addRelations({
    from: parentNode.key,
    to: classId,
    relationship: "composition"
  });

  if (rule.declarations) {
    _.each(rule.declarations, function (declaration) {
      if (!declaration) return;
      var propName = declaration.property;
      var propValue = declaration.value;
      if (propName && propName.indexOf("--") === 0) {
        db.addProperty(classId, {
          name: propName,
          value: propValue,
          type: "var",
          visibility: "+"
        });
      } else {
        db.addProperty(classId, {
          name: propName,
          value: propValue,
          type: "",
          visibility: "+"
        });
      }
    });
  }
}

module.exports = { handleRule: handleRule };

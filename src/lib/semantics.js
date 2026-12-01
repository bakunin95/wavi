"use strict";
// Post-parse pass that answers cross-language questions the individual parsers cannot:
// which pages a stylesheet actually styles, and which files nothing reaches.
// It only reads the parsed model and adds edges/capabilities; it never executes the app.

/** Tokenise a CSS selector into simple tags, classes and ids. Pseudo-classes and attributes are ignored. */
function selectorTokens(selector) {
  var text = String(selector || "")
    .replace(/::?[A-Za-z-]+(\([^)]*\))?/g, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/[>+~]/g, " ");
  return text.match(/[.#]?[A-Za-z_][A-Za-z0-9_-]*/g) || [];
}

function usageOf(fileClass) {
  var usage = { tags: {}, classes: {}, ids: {} };
  (fileClass.capabilities || []).forEach(function (capability) {
    if (capability.kind === "htmlTag") usage.tags[capability.name] = true;
    else if (capability.kind === "htmlClass") usage.classes[capability.name] = true;
    else if (capability.kind === "htmlId") usage.ids[capability.name] = true;
  });
  return usage;
}

function tokenMatches(token, usage) {
  if (token.charAt(0) === ".") return usage.classes[token.slice(1)] === true;
  if (token.charAt(0) === "#") return usage.ids[token.slice(1)] === true;
  return usage.tags[token] === true;
}

function selectorMatchesPage(selector, usage) {
  var tokens = selectorTokens(selector);
  for (var i = 0; i < tokens.length; i++) {
    if (tokenMatches(tokens[i], usage)) return true;
  }
  return false;
}

/**
 * Add `styles` edges from a stylesheet to the pages that contain its selectors,
 * and mark stylesheets that no scanned page loads.
 * @param {Object} db - The analysis model
 */
function linkStylesheets(db) {
  var classes = db.getClasses();
  var pages = classes.filter(function (cls) {
    return cls.is_global === true && cls.type === "html";
  });
  var stylesheets = classes.filter(function (cls) {
    return cls.is_global === true && cls.type === "css";
  });
  if (!pages.length || !stylesheets.length) return;

  var usages = pages.map(function (page) {
    return { page: page, usage: usageOf(page) };
  });
  // A stylesheet can only style a page that actually loads it. Without this intersection a global
  // selector such as `body` would claim every page, including pages that never link the file.
  var loadedPages = {};
  db.getRelations().forEach(function (rel) {
    if (rel.relationship !== "htmlToCss") return;
    if (!loadedPages[rel.to]) loadedPages[rel.to] = {};
    loadedPages[rel.to][rel.from] = true;
  });

  stylesheets.forEach(function (stylesheet) {
    var selectors = (stylesheet.capabilities || [])
      .filter(function (capability) { return capability.kind === "selector"; })
      .map(function (capability) { return capability.name; });
    var pagesForStylesheet = loadedPages[stylesheet.key] || {};
    if (!loadedPages[stylesheet.key]) {
      db.addCapability(stylesheet.key, { kind: "orphan", name: "stylesheet", detail: "not linked from a scanned page" });
    }
    if (!selectors.length) return;

    var matched = [];
    usages.forEach(function (entry) {
      if (!pagesForStylesheet[entry.page.key]) return;
      var hits = selectors.filter(function (selector) {
        return selectorMatchesPage(selector, entry.usage);
      }).length;
      if (hits > 0) {
        db.addRelations({
          from: stylesheet.key,
          to: entry.page.key,
          relationship: "styles",
          cluster: true
        });
        matched.push({ page: entry.page, hits: hits });
      }
    });

    if (matched.length) {
      db.addCapability(stylesheet.key, { kind: "styles", name: "pages", detail: String(matched.length) });
    }
  });
}

module.exports = { linkStylesheets: linkStylesheets, selectorTokens: selectorTokens };

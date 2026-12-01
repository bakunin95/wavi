var utils = require("../utils/utils");
var cheerio = require("cheerio");
var _ = require("underscore")._;
var db = require("../lib/database");
var scriptLinkResolver = require("./html/scriptLinkResolver");

// Document skeleton tags say nothing about the application, so they stay transparent:
// no box and no property, but their children are still visited.
var TRANSPARENT_TAGS = { html: true, head: true, body: true };
// Leaf tags that carry no documentation value of their own.
var IGNORED_LEAF_TAGS = { meta: true, base: true, br: true, hr: true, wbr: true, title: true };

function safeParseDom(node, data) {
  try {
    return cheerio.load(data);
  } catch (e) {
    db.addWarning(
      "HTML parse error in " +
        (node && node.name ? node.name : "unknown file")
    );
    return cheerio.load("");
  }
}

/** Resolve a local href/action to an identified file, ignoring anchors, queries and external URLs. */
function resolveLocalFile(rawValue, parentFile, extension) {
  if (!rawValue) return null;
  var value = String(rawValue).trim();
  if (!value || value.charAt(0) === "#" || /^(mailto:|tel:|javascript:|data:|https?:|\/\/)/i.test(value)) return null;
  value = value.split("#")[0].split("?")[0];
  if (!value) return null;
  var correctedPath = utils.normalizePathForMatch(
    utils.correctPathSync(value, parentFile.name, extension),
    parentFile.name
  );
  return _.findWhere(db.getIdentifiedFiles() || [], { name: correctedPath }) || null;
}

function addPageEdge(parentFile, target, relationship) {
  if (!target || target.id === parentFile.key) return;
  db.addRelations({
    from: parentFile.key,
    to: target.id,
    relationship: relationship,
    cluster: true
  });
}

/** Remember which tags, classes and ids a page uses, so stylesheets can be matched to pages later. */
function recordElementFacts($, elem, tag, parentFile) {
  db.addCapability(parentFile.key, { kind: "htmlTag", name: tag });
  var idAttr = $(elem).attr("id");
  if (idAttr) db.addCapability(parentFile.key, { kind: "htmlId", name: idAttr });
  var classAttr = $(elem).attr("class");
  if (classAttr) {
    classAttr.split(/\s+/).filter(Boolean).forEach(function (name) {
      db.addCapability(parentFile.key, { kind: "htmlClass", name: name });
    });
  }
}

async function walkDom($, parentFile) {
  const roots = $.root().children().toArray();
  for (const elem of roots) {
    await visitNode($, elem, null, parentFile);
  }
}

async function visitNode($, elem, parentNode, parentFile) {
  const tagNode = $(elem).get(0);
  if (!tagNode || !tagNode.tagName) return;

  const tag = tagNode.tagName;
  let currentKey = parentNode ? parentNode.key : parentFile.key;
  let currentNode = parentNode;
  const transparent = TRANSPARENT_TAGS[tag] === true;

  // Record every element, including html/head/body: selectors such as `body { ... }` need them.
  recordElementFacts($, elem, tag, parentFile);

  if (tag === "script") {
    const src = $(elem).attr("src");
    if (src) {
      scriptLinkResolver.addResource(src, parentFile, ".js", "htmlToJs", db, utils);
      db.addCapability(parentFile.key, { kind: "asset", name: "script", detail: src });
    } else {
      // Inline scripts are behaviour, but not a structural unit: record a short preview instead of a box.
      const scriptName = $(elem).attr("id") || "inline script";
      const code = String($(elem).html() || "").trim();
      const firstLine = code.split(/\r?\n/)[0];
      db.addCapability(parentFile.key, {
        kind: "inlineScript",
        name: scriptName,
        detail: firstLine
      });
    }
  }

  if (tag === "link") {
    const href = $(elem).attr("href");
    if (href) {
      scriptLinkResolver.addResource(href, parentFile, undefined, "htmlToCss", db, utils);
      db.addCapability(parentFile.key, { kind: "asset", name: "stylesheet", detail: href });
    }
  }

  if (tag === "style" && $(elem).children().length === 0) {
    const styleName = $(elem).attr("id") || "inline style";
    const css = String($(elem).html() || "").trim();
    db.addCapability(parentFile.key, {
      kind: "inlineStyle",
      name: styleName,
      detail: css ? css.split(/\r?\n/)[0] : ""
    });
  }

  if (tag === "template") {
    const templateName = $(elem).attr("id") || "template";
    const classId = db.addClass({
      name: templateName,
      fill: "pink",
      type: "template",
      file: parentFile.name,
      cluster: parentFile.cluster
    });
    db.addRelations({ from: currentKey, to: classId, relationship: "composition" });
    currentKey = classId;
    currentNode = db.getClass(classId);
  }

  if (tag === "a" || tag === "area") {
    const href = $(elem).attr("href");
    const target = resolveLocalFile(href, parentFile);
    if (target) addPageEdge(parentFile, target, "navigatesTo");
    if (href) {
      db.addCapability(parentFile.key, {
        kind: "navigation",
        name: href,
        detail: target ? "internal page" : "external link"
      });
    }
  }

  if (tag === "form") {
    const action = $(elem).attr("action") || "";
    const method = ($(elem).attr("method") || "get").toUpperCase();
    db.addCapability(parentFile.key, { kind: "form", name: method, detail: action || "(same page)" });
    const target = resolveLocalFile(action, parentFile);
    if (target) addPageEdge(parentFile, target, "submitsTo");
  }

  const hasChildren = $(elem).children().length > 0;
  const handledInline = tag === "script" || tag === "style" || tag === "template";

  if (!hasChildren && !handledInline && !transparent && !IGNORED_LEAF_TAGS[tag]) {
    let name = tag;
    const idAttr = $(elem).attr("id");
    const classAttr = $(elem).attr("class");
    if (idAttr) {
      name = tag + "#" + idAttr;
      if (classAttr) {
        name += "." + classAttr.split(/\s+/).join(".");
      }
    } else if (classAttr) {
      name = tag + "." + classAttr.split(/\s+/).join(".");
    }

    let type = tag;
    if (tag && tag.indexOf("-") !== -1) {
      type = "custom-element";
    }

    let value;
    if (tag === "link") {
      value = $(elem).attr("href");
    } else if (tag === "script" || tag === "img" || tag === "iframe" || tag === "source") {
      value = $(elem).attr("src");
    }

    // Anchors already produce a navigation capability and edge; a duplicate property would only add noise.
    if (tag !== "a" && tag !== "area") {
      db.addProperty(currentKey, {
        name: name,
        value: value,
        type: type,
        visibility: "+"
      });
    }
  } else if (hasChildren && !handledInline && !transparent) {
    const displayName =
      $(elem).attr("id") ||
      $(elem).attr("class") ||
      tag ||
      "root";
    const classId = db.addClass({
      name: displayName,
      fill: "pink",
      type: tag,
      file: parentFile.name,
      cluster: parentFile.cluster
    });
    db.addRelations({
      from: currentKey,
      to: classId,
      relationship: "composition"
    });
    if (tag === "form") {
      db.addProperty(classId, { name: "method", value: ($(elem).attr("method") || "GET").toUpperCase(), type: "", visibility: "+" });
      db.addProperty(classId, { name: "action", value: $(elem).attr("action") || "", type: "", visibility: "+" });
    }
    currentKey = classId;
    currentNode = db.getClass(classId);
  }

  const children = $(elem).children().toArray();
  for (const child of children) {
    await visitNode($, child, currentNode, parentFile);
  }
}

async function parse(fileClass) {
  try {
    const [node, data] = await utils.read_node(fileClass);
    const $ = safeParseDom(node, data);

    const title = $("title").first().text().trim();
    const lang = $("html").first().attr("lang") || "";
    if (title) db.addProperty(node.key, { name: "title", value: title, type: "page", visibility: "+" });
    if (lang) db.addProperty(node.key, { name: "lang", value: lang, type: "page", visibility: "+" });
    db.addCapability(node.key, {
      kind: "page",
      name: title,
      detail: lang ? "lang=" + lang : ""
    });

    await walkDom($, node);
  } catch (err) {
    db.addWarning(
      "HTML parse error in " +
        (fileClass && fileClass.name ? fileClass.name : "unknown file") +
        ": " +
        (err && err.message ? err.message : String(err))
    );
  }
}

module.exports = { parse: parse, resolveLocalFile: resolveLocalFile };

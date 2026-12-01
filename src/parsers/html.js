var utils = require("../utils/utils");
var cheerio = require("cheerio");
var _ = require("underscore")._;
var db = require("../lib/database");
var scriptLinkResolver = require("./html/scriptLinkResolver");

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
  let currentKey = parentFile.key;
  let currentNode = parentNode;

  if (tag === "script") {
    const src = $(elem).attr("src");
    if (src) {
      scriptLinkResolver.addResource(src, parentFile, ".js", "htmlToJs", db, utils);
    } else {
      const scriptName = $(elem).attr("id") || "inline script";
      const classId = db.addClass({
        name: scriptName,
        fill: "khaki",
        type: "inline script",
        file: parentFile.name,
        cluster: parentFile.cluster
      });
      db.addRelations({
        from: currentKey,
        to: classId,
        relationship: "composition"
      });
      currentKey = classId;
      currentNode = db.getClass(classId);
    }
  }

  if (tag === "link") {
    const href = $(elem).attr("href");
    if (href) {
      scriptLinkResolver.addResource(href, parentFile, undefined, "htmlToCss", db, utils);
    }
  }

  if (tag === "style" && $(elem).children().length === 0) {
    const styleName = $(elem).attr("id") || "inline style";
    const classId = db.addClass({
      name: styleName,
      fill: "palegreen",
      type: "inline style",
      file: parentFile.name,
      cluster: parentFile.cluster
    });
    db.addRelations({
      from: currentKey,
      to: classId,
      relationship: "composition"
    });
    currentKey = classId;
    currentNode = db.getClass(classId);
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
    db.addRelations({
      from: currentKey,
      to: classId,
      relationship: "composition"
    });
    currentKey = classId;
    currentNode = db.getClass(classId);
  }

  const hasChildren = $(elem).children().length > 0;
  if (!hasChildren && tag !== "style" && tag !== "template") {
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
    if (_.contains(["link", "a"], tag)) {
      value = $(elem).attr("href");
    }
    if (tag === "script") {
      value = $(elem).attr("src");
    }
    if (tag === "a") {
      name = "link";
    }

    db.addProperty(currentKey, {
      name: name,
      value: value,
      type: type,
      visibility: "+"
    });
  } else if (hasChildren && tag !== "script" && tag !== "style" && tag !== "template") {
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

module.exports = { parse: parse };

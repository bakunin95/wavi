
var utils = require("../utils/utils");
var cheerio = require("cheerio");
var _ = require("underscore")._;
var db = require("../lib/database");

let instance = null;

class Html {
  constructor() {
    if (!instance) {
      instance = this;
    }
    return instance;
  }

  async operation_html(fileClass) {
    try {
      const [node, data] = await utils.read_node(fileClass);
      const $ = this.safeParseDom(node, data);
      await this.walkDom($, node);
    } catch (err) {
      db.addWarning(
        "HTML parse error in " +
          (fileClass && fileClass.name ? fileClass.name : "unknown file") +
          ": " +
          (err && err.message ? err.message : String(err))
      );
    }
  }

  safeParseDom(node, data) {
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

  async walkDom($, parentFile) {
    const roots = $.root().children().toArray();
    for (const elem of roots) {
      await this.visitElement($, elem, null, parentFile);
    }
  }

  async visitElement($, elem, parentNode, parentFile) {
    const tagNode = $(elem).get(0);
    if (!tagNode || !tagNode.tagName) return;

    const tag = tagNode.tagName;
    let currentKey = parentFile.key;
    let currentNode = parentNode;

    // <script>
    if (tag === "script") {
      const src = $(elem).attr("src");
      if (src) {
        const correctedPath = utils.normalizePathForMatch(
          utils.correctPathSync(src, parentFile.name, ".js"),
          parentFile.name
        );
        const candidate = _.findWhere(db.getIdentifiedFiles(), {
          name: correctedPath
        });
        if (candidate) {
          db.addRelations({
            from: parentFile.key,
            to: candidate.id,
            relationship: "htmlToJs",
            cluster: true
          });
        }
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

    // <link>
    if (tag === "link") {
      const href = $(elem).attr("href");
      if (href) {
        const correctedPath = utils.normalizePathForMatch(
          utils.correctPathSync(href, parentFile.name),
          parentFile.name
        );
        const candidate = _.findWhere(db.getIdentifiedFiles(), {
          name: correctedPath
        });
        if (candidate) {
          db.addRelations({
            from: parentFile.key,
            to: candidate.id,
            relationship: "htmlToCss",
            cluster: true
          });
        }
      }
    }

    // <style> (inline)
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

    // <template>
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
      await this.visitElement($, child, currentNode, parentFile);
    }
  }
}

module.exports = new Html();
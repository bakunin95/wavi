var cssparse = require("css").parse;
var utils = require("../utils/utils");
var db = require("../lib/database");
var _ = require("underscore")._;

let instance = null;

class Css {
  constructor() {
    if (!instance) {
      instance = this;
    }
    return instance;
  }

  async operation_css(fileClass) {
    try {
      const [node, data] = await utils.read_node(fileClass);
      const ast = this.safeParseCss(node, data);
      await this.walkCssAst(node, ast);
    } catch (err) {
      db.addWarning(
        "CSS parse error in " +
          (fileClass && fileClass.name ? fileClass.name : "unknown file") +
          ": " +
          (err && err.message ? err.message : String(err))
      );
    }
  }

  safeParseCss(node, data) {
    try {
      return cssparse(data);
    } catch (e) {
      db.addWarning(
        "CSS parse error in " +
          (node && node.name ? node.name : "unknown file")
      );
      return { stylesheet: { rules: [] } };
    }
  }

  async walkCssAst(parentFile, ast) {
    const rules = (ast && ast.stylesheet && ast.stylesheet.rules) || [];
    for (const rule of rules) {
      await this.handleRule(rule, parentFile, {
        key: parentFile.key,
        name: parentFile.name,
        cluster: parentFile.cluster
      });
    }
  }

  async handleRule(rule, parentFile, parentNode) {
    if (!rule) return;

    if (rule.type === "media" && rule.rules && rule.rules.length > 0) {
      const mediaName = "@media " + (rule.media || "");
      const mediaClassId = db.addClass({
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
      const mediaNode = {
        key: mediaClassId,
        name: parentFile.name,
        cluster: parentFile.cluster
      };
      for (const innerRule of rule.rules) {
        await this.handleRule(innerRule, parentFile, mediaNode);
      }
      return;
    }

    if (rule.selectors && !_.isUndefined(rule.selectors)) {
      const selectorText = rule.selectors
        .map(function (s) {
          return s && typeof s === "string" ? s.trim() : "";
        })
        .filter(Boolean)
        .join(", ");
      if (selectorText) {
        const name = utils.escapeHTML(selectorText);
        const value =
          (rule.declarations ? rule.declarations.length : 0) + " props";

        const classId = db.addClass({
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
            const propName = declaration.property;
            const propValue = declaration.value;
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
    }
  }
}

module.exports = new Css();

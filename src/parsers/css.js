var cssparse = require("css").parse;
var utils = require("../utils/utils");
var db = require("../lib/database");
var ruleHandler = require("./css/ruleHandler");

function safeParseCss(node, data) {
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

async function walkCssAst(parentFile, ast) {
  const rules = (ast && ast.stylesheet && ast.stylesheet.rules) || [];
  const parentNode = {
    key: parentFile.key,
    name: parentFile.name,
    cluster: parentFile.cluster
  };
  for (const rule of rules) {
    ruleHandler.handleRule(rule, parentFile, parentNode, db, utils);
  }
}

async function parse(fileClass) {
  try {
    const [node, data] = await utils.read_node(fileClass);
    const ast = safeParseCss(node, data);
    await walkCssAst(node, ast);
    const ruleCount = db.getClasses().filter(function (cls) {
      return cls.is_global !== true && cls.file === node.name && cls.type === "css";
    }).length;
    db.addCapability(node.key, {
      kind: "stylesheet",
      name: ruleCount + " rule" + (ruleCount === 1 ? "" : "s")
    });
  } catch (err) {
    db.addWarning(
      "CSS parse error in " +
        (fileClass && fileClass.name ? fileClass.name : "unknown file") +
        ": " +
        (err && err.message ? err.message : String(err))
    );
  }
}

module.exports = { parse: parse };

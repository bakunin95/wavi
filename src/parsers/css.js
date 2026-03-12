var cssparse = require("css").parse;
var utils = require("../utils/utils");
var db = require("../lib/database");
var async = require("async");
var _ = require('underscore')._;
var path = require('path');


let instance = null;

class Css {
        constructor() {
                if (!instance) {
                        instance = this;
                }

                return instance;
        }


        operation_css(file) {
                return new Promise(
                        function (resolve, reject) {
                                Promise.resolve(file)
                                        .then(utils.read_node)
                                        .then(instance.parse_css)
                                        .then(instance.find_css_elements)
                                        .catch(error => { console.log(error); })
                                        .then(function () {
                                                resolve();
                                        });

                        });
        }
        parse_css(result) {
                return new Promise(
                        function (resolve, reject) {
                                try {
                                        let path = result[0];
                                        let data = result[1];
                                        let ast = cssparse(data);
                                        resolve([path, ast]);
                                } catch (e) {
                                        db.addWarning("CSS parse error in " + (result[0] && result[0].name ? result[0].name : "unknown file"));
                                        resolve([result[0], { stylesheet: { rules: [] } }]);
                                }
                        });
        }
        find_css_elements(result) {
                return new Promise(
                        function (resolve, reject) {
                                let parent = result[0];
                                let ast = result[1];

                                function handleRule(rule, parentNode, done) {
                                        if (!rule) {
                                                return done();
                                        }
                                        // @media block: create a parent node and recurse into its rules.
                                        if (rule.type === "media" && rule.rules && rule.rules.length > 0) {
                                                let mediaName = "@media " + (rule.media || "");
                                                let mediaClassId = db.addClass({ name: mediaName, fill: "palegreen", type: "media", file: parent.name, cluster: parent.cluster });
                                                db.addRelations({ from: parentNode.key, to: mediaClassId, relationship: "composition" });
                                                let mediaNode = { key: mediaClassId, name: parent.name, cluster: parent.cluster };
                                                async.each(rule.rules, function (innerRule, cbInner) {
                                                        handleRule(innerRule, mediaNode, cbInner);
                                                }, function () {
                                                        done();
                                                });
                                                return;
                                        }

                                        if (rule.selectors !== null && _.isUndefined(rule.selectors) == false) {
                                                let name = utils.escapeHTML(rule.selectors.join(" "));
                                                let value = (rule.declarations ? rule.declarations.length : 0) + " props";


                                                let classId = db.addClass({ name: name, fill: "palegreen", type: "css", file: parent.name, cluster: parent.cluster });
                                                db.addRelations({ from: parentNode.key, to: classId, relationship: "composition" });

                                                if (rule.declarations) {
                                                        _.each(rule.declarations, function (declaration) {
                                                                if (!declaration) return;
                                                                let propName = declaration.property;
                                                                let propValue = declaration.value;
                                                                if (propName && propName.indexOf("--") === 0) {
                                                                        // CSS variable
                                                                        db.addProperty(classId, { name: propName, value: propValue, type: "var", visibility: "+" });
                                                                } else {
                                                                        db.addProperty(classId, { name: propName, value: propValue, type: "", visibility: "+" });
                                                                }
                                                        });
                                                }
                                        }
                                        done();
                                }

                                async.each(ast.stylesheet.rules, function (rule, cbVar) {
                                        handleRule(rule, parent, cbVar);
                                }, function (err) {
                                        resolve();
                                })

                        });
        }


}

module.exports = new Css();

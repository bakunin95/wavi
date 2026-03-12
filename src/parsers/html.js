
var utils = require("../utils/utils");
var cheerio = require('cheerio');
var _ = require('underscore')._;
var db = require("../lib/database");

let instance = null;

class Html {
        constructor() {
                if (!instance) {
                        instance = this;
                }

                return instance;
        }


        find_html_elements(result) {
                return new Promise(
                        function (resolve, reject) {
                                let parent = result[0];
                                let $ = result[1];


                                _.each($.root(), function (elem) {
                                        instance.recursive_element($, elem, null, parent);
                                });

                                resolve();

                        });
        }
        recursive_element($, elem, parent, parent_file) {

                let tag = $(elem).get(0).tagName;
                let value;
                let name = "";
                let type = tag;
                let current = parent_file.key;
                if (parent !== null) {
                        current = parent.key;
                }

                if (tag === "script") {
                        if ($(elem).attr("src") !== undefined) {
                                let correctedPath = utils.normalizePathForMatch(utils.correctPathSync($(elem).attr("src"), parent_file.name, ".js"), parent_file.name);
                                let candidate = _.findWhere(db.getIdentifiedFiles(), { name: correctedPath });
                                if (candidate !== undefined) {
                                        db.addRelations({ from: parent_file.key, to: candidate.id, relationship: "htmlToJs", cluster: true });
                                }
                        } else {
                                // Inline script: represent as separate node in the HTML file.
                                let scriptName = $(elem).attr("id") || "inline script";
                                let classId = db.addClass({ name: scriptName, fill: "khaki", type: "inline script", file: parent_file.name, cluster: parent_file.cluster });
                                db.addRelations({ from: current, to: classId, relationship: "composition" });
                                current = classId;
                                parent = db.getClass(classId);
                        }
                }


                if (tag === "link") {
                        if ($(elem).attr("href") !== undefined) {
                                let correctedPath = utils.normalizePathForMatch(utils.correctPathSync($(elem).attr("href"), parent_file.name), parent_file.name);
                                let candidate = _.findWhere(db.getIdentifiedFiles(), { name: correctedPath });
                                if (candidate !== undefined) {
                                        db.addRelations({ from: parent_file.key, to: candidate.id, relationship: "htmlToCss", cluster: true });
                                }
                        }
                }

                if (tag === "style" && $(elem).children().length === 0) {
                        // Inline style block
                        let styleName = $(elem).attr("id") || "inline style";
                        let classId = db.addClass({ name: styleName, fill: "palegreen", type: "inline style", file: parent_file.name, cluster: parent_file.cluster });
                        db.addRelations({ from: current, to: classId, relationship: "composition" });
                        current = classId;
                        parent = db.getClass(classId);
                }

                if (tag === "template") {
                        // Treat template as a container node
                        let templateName = $(elem).attr("id") || "template";
                        let classId = db.addClass({ name: templateName, fill: "pink", type: "template", file: parent_file.name, cluster: parent_file.cluster });
                        db.addRelations({ from: current, to: classId, relationship: "composition" });
                        current = classId;
                        parent = db.getClass(classId);
                }

                if ($(elem).children().length === 0 && tag !== "style" && tag !== "template") {
                        name = tag;

                        if ($(elem).attr("id") !== undefined) {
                                name = $(elem).attr("id");
                        }

                        if (tag && tag.indexOf("-") !== -1) {
                                // Custom element
                                type = "custom-element";
                        }

                        if (_.contains(['link', 'a', 'ddd'], tag)) {
                                value = $(elem).attr("href")
                        }

                        if (tag === "script") {
                                value = $(elem).attr("src")
                        }

                        if (tag === "a") {
                                name = "link"
                        }

                        db.addProperty(current, { name: name, value: value, type: type, visibility: "+" });
                }
                else if ($(elem).children().length > 0 && tag !== "script" && tag !== "style" && tag !== "template") {
                        let displayName = name || tag || "root";
                        let classId = db.addClass({ name: displayName, fill: "pink", type: type, file: parent_file.name, cluster: parent_file.cluster });
                        db.addRelations({ from: current, to: classId, relationship: "composition" });
                        current = classId;
                        parent = db.getClass(classId);
                }

                if ($(elem).children().length > 0) {
                        _.each($(elem).children(), function (child) {
                                instance.recursive_element($, child, parent, parent_file);
                        });

                }

        }
        operation_html(file) {
                return new Promise(
                        function (resolve, reject) {
                                Promise.resolve(file)
                                        .then(utils.read_node)
                                        .then(instance.parse_dom)
                                        .then(instance.find_html_elements)
                                        .catch(error => { console.log("err", error); })
                                        .then(function () {
                                                resolve();
                                        });

                        });
        }
        parse_dom(result) {
                return new Promise(
                        function (resolve, reject) {
                                try {
                                        let node = result[0];
                                        let data = result[1];
                                        let $ = cheerio.load(data);
                                        resolve([node, $]);
                                } catch (e) {
                                        db.addWarning("HTML parse error in " + (result[0] && result[0].name ? result[0].name : "unknown file"));
                                        resolve([result[0], cheerio.load("")]);
                                }

                        });
        }

}

module.exports = new Html();
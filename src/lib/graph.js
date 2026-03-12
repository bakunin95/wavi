var _ = require('underscore')._;


function normalizeId(prefix, value) {
        var base = String(value || "")
                .replace(/[^a-zA-Z0-9]+/g, "_")
                .replace(/^_+|_+$/g, "");
        if (!base) {
            base = "anonymous";
        }
        return prefix + base;
}

function getStereotype(type) {
        if (!type) return "";
        var t = String(type).toLowerCase();
        if (t === "html") return "HTML";
        if (t === "css") return "CSS";
        if (t === "js" || t === "jsx") return "JavaScript";
        if (t === "ts" || t === "tsx") return "TypeScript";
        if (t === "json") return "JSON";
        if (t === "function") return "JS_SCOPE";
        return t.toUpperCase();
}

function sanitizeMermaidLine(s) {
        if (typeof s !== "string") return String(s);
        return s.replace(/[\r\n]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

module.exports = {
        createMermaid: function (options, classes, relations) {
                var lines = [];
                lines.push("classDiagram");

                var byId = {};
                classes.forEach(function (cls) {
                        byId[cls.key] = cls;
                });

                var sorted = _.sortBy(classes, function (c) { return c.key; });

                sorted.forEach(function (cls) {
                        var isFileLevel = cls.is_global === true;
                        var prefix = isFileLevel ? "File_" : "Class_";
                        var displayName = (isFileLevel && cls.name) ? cls.name : (cls.name || ("class_" + cls.key));
                        var aliasSource = (cls.file || cls.name || ("class_" + cls.key));
                        var alias = normalizeId(prefix, aliasSource);
                        if (!isFileLevel) alias = alias + "_" + cls.key;
                        cls._mermaidId = alias;

                        var stereotype = getStereotype(cls.type);

                        var body = [];
                        if (stereotype) {
                                body.push("«" + stereotype + "»");
                        }

                        var uniqueProps = _.unique(cls.properties || []);
                        uniqueProps.forEach(function (p) {
                                body.push(sanitizeMermaidLine(p));
                        });

                        var uniqueMethods = _.unique(cls.methods || []);
                        uniqueMethods.forEach(function (m) {
                                body.push(sanitizeMermaidLine(m));
                        });

                        var safeLabel = displayName.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\]/g, "\\]");
                        var header = "    class " + alias + '["' + safeLabel + '"] {';
                        lines.push(header);
                        body.forEach(function (b) {
                                lines.push("      " + b);
                        });
                        lines.push("    }");
                        lines.push("");
                });

                relations.forEach(function (rel, idx) {
                        var fromCls = byId[rel.from];
                        var toCls = byId[rel.to];
                        if (!fromCls || !toCls) return;
                        var fromId = fromCls._mermaidId || normalizeId("Class_", rel.from);
                        var toId = toCls._mermaidId || normalizeId("Class_", rel.to);

                        var arrow = rel.relationship === "composition" ? "*--" : "-->";
                        var label = rel.relationship ? rel.relationship : "relation";

                        lines.push("    " + fromId + " " + arrow + " " + toId + ' : ' + label);
                });

                return lines.join("\n");
        }

}
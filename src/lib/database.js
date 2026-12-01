var _ = require('underscore')._;
var parsersHelper = require("../utils/parsersHelper");

/** In-memory analysis model: classes, relations, identifiedFiles, directoryTree. Injected into pipeline steps. */
var db = module.exports = {
        classes: [],
        relations: [],
        count: 0,
        warnings: [],
        reset: function () {
                db.classes = [];
                db.relations = [];
                db.count = 0;
                db.warnings = [];
                db.identifiedFiles = undefined;
        },
        addProperty: function (classId, property) {
                property.name = parsersHelper.removeSpecialChar(property.name);
                property.name = parsersHelper.reduceLength(property.name, 30)
                if (classId !== undefined && property.name !== undefined && property.name !== "") {
                        property.value = parsersHelper.removeSpecialChar(parsersHelper.reduceLength(property.value, 30));
                        let prop = property.visibility + property.name;
                        if (property.type !== null && property.type !== "" && property.type !== "undefined") {
                                prop += " : " + property.type;
                        }
                        if (property.value !== null && property.value !== "" && property.value !== undefined && property.value !== "null") {
                                prop += " = " + property.value;
                        }
                        if (db.classes[classId].properties.indexOf(prop) === -1) {
                                db.classes[classId].properties.push(prop);
                        }
                }
        },
        addMethod: function (classId, method) {
                if (classId !== undefined) {
                        method.name = parsersHelper.removeSpecialChar(parsersHelper.reduceLength(method.name, 30));
                        method.value = parsersHelper.removeSpecialChar(parsersHelper.reduceLength(method.value, 30));
                        db.classes[classId].methods.push(method.visibility + method.name + "(" + method.value + ")");
                }
        },
        addClass: function (myClass) {
                myClass.key = db.count;
                if (myClass.fill === null || myClass.fill === undefined) {
                        myClass.fill = "lightyellow";
                }
                myClass.properties = [];
                myClass.methods = [];
                db.count++;
                db.classes.push(myClass);
                return db.count - 1;
        },
        setClass: function (key, newClass) {
                db.classes[key] = _.extend(db.classes[key], newClass);
        },
        addRelations: function (rel) {
                var exists = db.relations.some(function (r) {
                        return r.from === rel.from && r.to === rel.to && r.relationship === rel.relationship;
                });
                if (!exists) db.relations.push(rel);
        },
        getClass: function (classId) {
                return db.classes[classId];
        },
        getClasses: function () {
                return db.classes;
        },
        getRelations() {
                return db.relations;
        },
        addWarning: function (warning) {
                db.warnings.push(warning);
        },
        getWarnings: function () {
                return db.warnings;
        },

        setIdentifiedFiles: function (identifiedFiles) {
                db.identifiedFiles = identifiedFiles;
        },
        getIdentifiedFiles: function () {
                return db.identifiedFiles;
        },
        setDirectoryTree: function (tree) {
                db.directoryTree = tree;
        },
        getDirectoryTree: function () {
                return db.directoryTree;
        },
        /** Plain-data copy of the model, for the cache snapshot. */
        snapshot: function () {
                return {
                        classes: db.classes,
                        relations: db.relations,
                        warnings: db.warnings,
                        identifiedFiles: db.identifiedFiles || []
                };
        },
        /** Replace the model with a snapshot made by snapshot(). */
        restore: function (model) {
                db.classes = model.classes || [];
                db.relations = model.relations || [];
                db.warnings = model.warnings || [];
                db.identifiedFiles = model.identifiedFiles || [];
                db.count = db.classes.length;
        }
}
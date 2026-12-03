var _ = require('underscore')._;
var parsersHelper = require("../utils/parsersHelper");
var capabilities = require("./capabilities");
var tree = require("./tree");

/**
 * In-memory analysis model. Classes are stored in a folder/file tree (see tree.js); getClasses() is a
 * flat view derived from it. Parsers use the same methods as before.
 */
var db = module.exports = {
        store: tree.createStore(null),
        flat: null,
        relations: [],
        count: 0,
        warnings: [],
        reset: function () {
                db.store = tree.createStore(db.store.rootFolder);
                db.flat = null;
                db.relations = [];
                db.count = 0;
                db.warnings = [];
                db.identifiedFiles = undefined;
                db.aliasResolver = null;
        },
        setRootFolder: function (rootFolder) {
                db.store = tree.createStore(rootFolder);
                db.flat = null;
        },
        addProperty: function (classId, property) {
                property.name = parsersHelper.removeSpecialChar(property.name);
                property.name = parsersHelper.reduceLength(property.name, 40)
                if (classId !== undefined && property.name !== undefined && property.name !== "") {
                        property.value = parsersHelper.removeSpecialChar(parsersHelper.reduceLength(property.value, 60));
                        let prop = property.visibility + property.name;
                        if (property.type !== null && property.type !== "" && property.type !== "undefined") {
                                prop += " : " + property.type;
                        }
                        if (property.value !== null && property.value !== "" && property.value !== undefined && property.value !== "null") {
                                prop += " = " + property.value;
                        }
                        var cls = db.getClass(classId);
                        if (cls.properties.indexOf(prop) === -1) {
                                cls.properties.push(prop);
                        }
                }
        },
        addMethod: function (classId, method) {
                if (classId !== undefined) {
                        method.name = parsersHelper.removeSpecialChar(parsersHelper.reduceLength(method.name, 30));
                        method.value = parsersHelper.removeSpecialChar(parsersHelper.reduceLength(method.value, 60));
                        db.getClass(classId).methods.push(method.visibility + method.name + "(" + method.value + ")");
                }
        },
        /**
         * Record one behavioural fact about a class: what the file does, in addition to what it contains.
         * Facts are de-duplicated and sorted so the output stays deterministic.
         */
        addCapability: function (classId, capability) {
                var cls = classId === undefined ? null : db.getClass(classId);
                if (!cls) return;
                if (!cls.capabilities) cls.capabilities = [];
                capabilities.add(cls.capabilities, capability);
        },
        getCapabilities: function (classId) {
                var cls = classId === undefined ? null : db.getClass(classId);
                return cls && cls.capabilities ? cls.capabilities : [];
        },
        addClass: function (myClass) {
                myClass.key = db.count;
                if (myClass.fill === null || myClass.fill === undefined) {
                        myClass.fill = "lightyellow";
                }
                myClass.properties = [];
                myClass.methods = [];
                myClass.capabilities = [];
                db.count++;
                tree.insertClass(db.store, myClass);
                db.flat = null;
                return db.count - 1;
        },
        /** Merge fields into a stored class. Changing name or file after insertion does not move it in the tree. */
        setClass: function (key, newClass) {
                _.extend(db.getClass(key), newClass);
        },
        addRelations: function (rel) {
                var exists = db.relations.some(function (r) {
                        return r.from === rel.from && r.to === rel.to && r.relationship === rel.relationship;
                });
                if (!exists) db.relations.push(rel);
        },
        getClass: function (classId) {
                return db.store.index[classId];
        },
        getClasses: function () {
                if (!db.flat) db.flat = tree.listClasses(db.store);
                return db.flat;
        },
        /** Tree view of the model: { root, relations }. This is what data.json holds. */
        getTree: function () {
                return tree.serialize(db.store, db.relations);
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
        /** tsconfig `paths` alias resolver for the JS parser (a function, or null). Not part of the snapshot. */
        setAliasResolver: function (aliasResolver) {
                db.aliasResolver = aliasResolver || null;
        },
        getAliasResolver: function () {
                return db.aliasResolver || null;
        },
        setDirectoryTree: function (dirTree) {
                db.directoryTree = dirTree;
        },
        getDirectoryTree: function () {
                return db.directoryTree;
        },
        /** Plain-data copy of the model for the cache snapshot. The classes are stored as the tree. */
        snapshot: function () {
                return {
                        tree: tree.toRaw(db.store),
                        relations: db.relations,
                        warnings: db.warnings,
                        identifiedFiles: db.identifiedFiles || []
                };
        },
        /** Replace the model with a snapshot made by snapshot(). */
        restore: function (model) {
                db.store = tree.fromRaw(model.tree);
                db.flat = null;
                db.relations = model.relations || [];
                db.warnings = model.warnings || [];
                db.identifiedFiles = model.identifiedFiles || [];
                db.count = db.getClasses().reduce(function (max, c) { return Math.max(max, c.key + 1); }, 0);
        }
}

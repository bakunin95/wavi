"use strict";
var path = require("path");

var FILE_TYPES = ["js", "ts", "jsx", "tsx"];
var DEFAULT_ENTRY_BASENAMES = ["index.js", "main.js"];
var DEFAULT_FILE_PROPERTY_COUNT_LIMIT = 20;
var DEFAULT_FILE_FAN_OUT_LIMIT = 10;
var DEFAULT_FILE_METHOD_COUNT_LIMIT = 20;
var DEFAULT_HUB_FAN_IN_LIMIT = 5;
var DEFAULT_HUB_FAN_OUT_LIMIT = 5;
var DEFAULT_CLASS_METHOD_LIMIT = 10;
var DEFAULT_CLASS_PROPERTY_LIMIT = 10;
var DEFAULT_LONG_METHOD_NAME_LENGTH = 50;
var DEFAULT_MAX_DEPENDENCY_CHAIN_DEPTH = 5;
var DEFAULT_UTILITY_CLASS_COUNT_LIMIT = 5;
var DEFAULT_MIN_REPEATED_PROPERTY_SET_SIZE = 3;
var DEFAULT_LAYER_NAMES = ["controller", "service", "repository", "facade", "manager", "helper", "model"];

var DOMAIN_KEYWORD_GROUPS = [
  ["login", "logout", "auth", "authenticate", "session", "token"],
  ["invoice", "payment", "pay", "billing", "charge", "refund"],
  ["pdf", "export", "generatepdf", "report", "print"],
  ["email", "sendemail", "mail", "notify"],
  ["cart", "checkout", "order", "shipment", "shipping"]
];

var LOW_LEVEL_PATH_SEGMENTS = ["utils", "lib", "helper", "helpers"];
var HIGH_LEVEL_PATH_SEGMENTS = ["parsers", "domain", "services", "core", "business", "models"];
var CONCEPT_KEYWORD_GROUPS = [
  ["cache", "cached", "loadcache", "savecache"],
  ["parser", "parse", "walk", "ast"],
  ["output", "write", "render", "format", "mermaid"],
  ["config", "cfg", "option", "setting"],
  ["log", "warn", "error", "debug"],
  ["db", "database", "repository", "query"],
  ["file", "path", "read", "write", "fs"],
  ["http", "request", "response", "fetch"]
];
var GENERIC_METHOD_PATTERNS = /^(public|private|protected)?(processData|handleThing|doWork|doSomething|handleData|processThing|execute|run|handle|process)(\(|$)/i;
var DOMAIN_LAYER_SEGMENTS = ["domain", "models", "core", "business", "services"];

var DP_MESSAGES = {
  strategy: "Encapsulate interchangeable algorithms behind a common interface. Refactoring: Define an interface (e.g. ParserStrategy with parse(file)), make each class implement it, inject the desired strategy into the client.",
  factoryMethod: "Centralize object creation to decouple from concrete classes. Refactoring: Define a factory method that encapsulates instantiation; let subclasses override if needed.",
  abstractFactory: "Provide an interface for creating families of related objects. Refactoring: Create an abstract factory interface and concrete factories per family; client uses the appropriate factory instance.",
  builder: "Separate construction of a complex object from its representation. Refactoring: Create a builder class with setter methods and a build() method; replace long constructors with builder usage.",
  singleton: "Ensure a single instance or use a module if stateless. Refactoring: If state is needed, add private constructor and static getInstance(); if stateless, replace with a plain module exporting functions.",
  facade: "Provide a unified interface to a subsystem. Refactoring: Create a facade class that exposes high-level methods and encapsulates orchestration; clients depend only on the facade.",
  observer: "Define one-to-many dependency for automatic notification. Refactoring: Define a subject with attach/detach; observers implement update(); subject notifies on state changes.",
  command: "Encapsulate a request as an object for parameterization, queuing, undo. Refactoring: Define a Command interface with execute(); concrete commands hold receiver references; invoker triggers commands.",
  state: "Allow an object to alter behavior when internal state changes. Refactoring: Define a State interface; create concrete state classes; context delegates to the current state object.",
  visitor: "Represent an operation on object structure without changing elements. Refactoring: Define Visitor with visit methods per element type; elements implement accept(visitor); add operations by new visitors.",
  composite: "Compose objects into tree structures for part-whole hierarchies. Refactoring: Define a component interface; implement leaf and composite; composite stores children and delegates operations.",
  decorator: "Attach additional responsibilities dynamically. Refactoring: Define a decorator that implements the interface and holds a component reference; override methods to add behavior then delegate.",
  mediator: "Encapsulate how a set of objects interact; promote loose coupling. Refactoring: Create a mediator that references colleagues; colleagues communicate only with the mediator.",
  chainOfResponsibility: "Give multiple objects a chance to handle a request. Refactoring: Define a handler interface with setNext and handle; concrete handlers chain together.",
  prototype: "Create new objects by copying a prototypical instance. Refactoring: Implement clone() in the class; clients create objects by cloning.",
  interpreter: "Define a representation for grammar and an interpreter. Refactoring: Define abstract expression with interpret(); implement terminal and non-terminal expressions; build and interpret AST.",
  memento: "Capture and restore object state without breaking encapsulation. Refactoring: Create a memento class; originator creates/restores from mementos; caretaker manages history.",
  adapter: "Convert an interface to what clients expect. Refactoring: Create an adapter that implements the target interface and holds the adaptee; adapter methods delegate to adaptee."
};

module.exports = {
  FILE_TYPES: FILE_TYPES,
  DEFAULT_ENTRY_BASENAMES: DEFAULT_ENTRY_BASENAMES,
  DEFAULT_FILE_PROPERTY_COUNT_LIMIT: DEFAULT_FILE_PROPERTY_COUNT_LIMIT,
  DEFAULT_FILE_FAN_OUT_LIMIT: DEFAULT_FILE_FAN_OUT_LIMIT,
  DEFAULT_FILE_METHOD_COUNT_LIMIT: DEFAULT_FILE_METHOD_COUNT_LIMIT,
  DEFAULT_HUB_FAN_IN_LIMIT: DEFAULT_HUB_FAN_IN_LIMIT,
  DEFAULT_HUB_FAN_OUT_LIMIT: DEFAULT_HUB_FAN_OUT_LIMIT,
  DEFAULT_CLASS_METHOD_LIMIT: DEFAULT_CLASS_METHOD_LIMIT,
  DEFAULT_CLASS_PROPERTY_LIMIT: DEFAULT_CLASS_PROPERTY_LIMIT,
  DEFAULT_LONG_METHOD_NAME_LENGTH: DEFAULT_LONG_METHOD_NAME_LENGTH,
  DEFAULT_MAX_DEPENDENCY_CHAIN_DEPTH: DEFAULT_MAX_DEPENDENCY_CHAIN_DEPTH,
  DEFAULT_UTILITY_CLASS_COUNT_LIMIT: DEFAULT_UTILITY_CLASS_COUNT_LIMIT,
  DEFAULT_MIN_REPEATED_PROPERTY_SET_SIZE: DEFAULT_MIN_REPEATED_PROPERTY_SET_SIZE,
  DEFAULT_LAYER_NAMES: DEFAULT_LAYER_NAMES,
  DOMAIN_KEYWORD_GROUPS: DOMAIN_KEYWORD_GROUPS,
  LOW_LEVEL_PATH_SEGMENTS: LOW_LEVEL_PATH_SEGMENTS,
  HIGH_LEVEL_PATH_SEGMENTS: HIGH_LEVEL_PATH_SEGMENTS,
  CONCEPT_KEYWORD_GROUPS: CONCEPT_KEYWORD_GROUPS,
  GENERIC_METHOD_PATTERNS: GENERIC_METHOD_PATTERNS,
  DOMAIN_LAYER_SEGMENTS: DOMAIN_LAYER_SEGMENTS,
  DP_MESSAGES: DP_MESSAGES
};

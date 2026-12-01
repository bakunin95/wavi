"use strict";

/**
 * Parser strategy interface: interchangeable parse algorithms behind a common shape.
 * Every parser implements: { name: string, extensions: string[], parse: (target) => Promise<void> }.
 * @param {Object} spec - { name, extensions, parse }
 * @returns {Object} - Valid strategy object for the registry
 */
function createParserStrategy(spec) {
  if (!spec || typeof spec.name !== "string" || !Array.isArray(spec.extensions) || typeof spec.parse !== "function") {
    throw new Error("parserStrategy: spec must have name (string), extensions (array), parse (function)");
  }
  return {
    name: spec.name,
    extensions: spec.extensions,
    parse: spec.parse
  };
}

module.exports = {
  createParserStrategy: createParserStrategy
};

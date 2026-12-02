"use strict";
var productService = require("../services/productService");

function list(req, res) {
  productService.listProducts().then(function (products) {
    res.json(products);
  });
}

module.exports = { list: list };

"use strict";
var express = require("express");
var router = express.Router();
var productController = require("../controllers/productController");

// Public catalog: no auth on purpose.
router.get("/", productController.list);

module.exports = router;

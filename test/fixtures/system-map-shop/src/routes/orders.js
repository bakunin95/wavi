"use strict";
var express = require("express");
var router = express.Router();
var requireAuth = require("../middleware/auth").requireAuth;
var orderController = require("../controllers/orderController");

router.get("/", requireAuth, orderController.list);
router.get("/:id", requireAuth, orderController.get);
router.post("/", requireAuth, orderController.create);
router.post("/:id/refund", requireAuth, orderController.refund);

module.exports = router;

"use strict";
var express = require("express");
var router = express.Router();
var adminController = require("../controllers/adminController");

// BUG on purpose: no requireAuth / requireAdmin here, so /api/admin/stats is public.
router.get("/stats", adminController.stats);

module.exports = router;

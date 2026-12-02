"use strict";
var redis = require("../lib/redis");

// Session cookie "sid" -> Redis key session:{sid}. Written by login,
// read here, deleted by logout.
function requireAuth(req, res, next) {
  var sid = req.cookies && req.cookies.sid;
  if (!sid) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  redis.get("session:" + sid).then(function (userId) {
    if (!userId) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    req.userId = userId;
    next();
  });
}

// Admin boundary: role=admin. Defined here, but the admin route does not use it.
function requireAdmin(req, res, next) {
  if (req.userRole !== "admin") {
    res.status(403).json({ error: "forbidden" });
    return;
  }
  next();
}

module.exports = { requireAuth: requireAuth, requireAdmin: requireAdmin };

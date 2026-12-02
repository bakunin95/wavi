"use strict";
var express = require("express");
var router = express.Router();
var redis = require("../lib/redis");

function login(req, res) {
  var sid = "sid-" + Date.now();
  redis.set("session:" + sid, String(req.body.userId), "EX", 3600).then(function () {
    res.cookie("sid", sid);
    res.json({ ok: true });
  });
}

function logout(req, res) {
  var sid = req.cookies && req.cookies.sid;
  if (sid) {
    redis.del("session:" + sid).then(function () {
      res.json({ ok: true });
    });
    return;
  }
  res.json({ ok: true });
}

router.post("/login", login);
router.post("/logout", logout);

module.exports = router;

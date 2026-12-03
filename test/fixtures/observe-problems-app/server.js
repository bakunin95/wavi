"use strict";
// Fixture Express app for the end-to-end Problems proof: every route is
// designed to trip one detector in src/lib/observe/problems.js.
//   GET /fast    — instant 200 (baseline, keeps the app median low)
//   GET /slow    — 400 ms handler (slow-route: p95 vs median; slow-step: the
//                  handler step dominates its request)
//   GET /hidden  — handler throws, error middleware answers 200
//                  (swallowed-error: exception recorded, request succeeded)
//   GET /boom    — handler throws, error middleware answers 500
//                  (failing route + exception; control, already proven)
//   GET /reject  — schedules an unhandled rejection 50 ms later, answers 200
//                  (unhandled-rejection standalone span)
//   GET /degrade — first 5 calls ~10 ms, then ~60 ms
//                  (slowing-down: second-half median 6x the first)
// The app registers its own unhandledRejection listener so the process keeps
// running after /reject (same pattern as test/fixtures/observe-reject/).
var express = require("express");

var app = express();
var degradeCalls = 0;

process.on("unhandledRejection", function (reason) {
  console.log("APP_HANDLED_REJECTION=" + (reason && reason.message));
});

app.get("/fast", function (req, res) {
  res.json({ ok: true });
});

app.get("/slow", function (req, res) {
  setTimeout(function () {
    res.json({ ok: true, slow: true });
  }, 400);
});

app.get("/hidden", function (req, res) {
  function explode() {
    throw new Error("hidden database failure");
  }
  explode();
  res.send("unreachable");
});

app.get("/boom", function (req, res) {
  function explode() {
    throw new Error("boom");
  }
  explode();
  res.send("unreachable");
});

app.get("/reject", function (req, res) {
  setTimeout(function () {
    Promise.reject(new Error("background boom"));
  }, 50);
  res.json({ ok: true });
});

app.get("/degrade", function (req, res) {
  degradeCalls++;
  var delay = degradeCalls <= 5 ? 10 : 60;
  setTimeout(function () {
    res.json({ ok: true, call: degradeCalls });
  }, delay);
});

// Error middleware: /hidden is swallowed (200), /boom is a real 500.
app.use(function (err, req, res, next) {
  if (req.path === "/hidden") {
    res.status(200).json({ ok: true, recovered: true });
  } else {
    res.status(500).json({ error: err.message });
  }
});

var server = app.listen(Number(process.env.PORT) || 0, function () {
  console.log("OBSERVE_FIXTURE_PORT=" + server.address().port);
});

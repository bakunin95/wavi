"use strict";
// Tiny Express app for the `wavi observe` integration test: two real routes,
// one that always 500s, and a port printed on listen so the test knows where
// to send requests (PORT=0 picks a free one).
var express = require("express");

var app = express();
app.use(express.json());

var todos = [{ id: 1, title: "demo" }];

app.get("/todos", function (req, res) { res.json(todos); });

app.get("/todos/:id", function (req, res) {
  var todo = todos.find(function (t) { return String(t.id) === req.params.id; });
  if (!todo) return res.status(404).json({ error: "not found" });
  res.json(todo);
});

app.get("/boom", function (req, res) { res.status(500).json({ error: "boom" }); });

var server = app.listen(Number(process.env.PORT) || 0, function () {
  console.log("OBSERVE_FIXTURE_PORT=" + server.address().port);
});

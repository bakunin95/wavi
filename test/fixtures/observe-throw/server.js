"use strict";
// Tiny Express app whose /crash route throws, for the `wavi observe`
// exception test. Prints its port on listen (PORT=0 picks a free one).
var express = require("express");

var app = express();

app.get("/crash", function (req, res) {
  function explode() {
    throw new TypeError("bad order");
  }
  explode();
  res.send("unreachable");
});

app.use(function (err, req, res, next) {
  res.status(500).json({ error: err.message });
});

var server = app.listen(Number(process.env.PORT) || 0, function () {
  console.log("OBSERVE_FIXTURE_PORT=" + server.address().port);
});

"use strict";
// Tiny http app that triggers an unhandled promise rejection 200ms after
// start, for the `wavi observe` rejection test. WAVI_FIXTURE_HANDLE=1
// registers an app-level handler so the process keeps running.
var http = require("http");

if (process.env.WAVI_FIXTURE_HANDLE === "1") {
  process.on("unhandledRejection", function (reason) {
    console.log("APP_HANDLED_REJECTION=" + (reason && reason.message));
  });
}

var server = http.createServer(function (req, res) {
  res.end("ok");
});

server.listen(Number(process.env.PORT) || 0, function () {
  console.log("OBSERVE_FIXTURE_PORT=" + server.address().port);
  setTimeout(function () {
    Promise.reject(new Error("unhandled boom"));
  }, 200);
});

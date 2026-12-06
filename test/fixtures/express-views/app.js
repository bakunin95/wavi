"use strict";
// Demo app for `wavi map` server views: Express + EJS, rendered from views/.
// The response object is `res` on most routes and `response` on /about —
// the render detector must not depend on the parameter name.
var express = require("express");
var path = require("path");

var app = express();
app.set("view engine", "ejs");
app.set("views", path.join(__dirname, "views"));

app.get("/", function (req, res) {
  res.render("index", { title: "Todos", todos: [], summary: "0 done" });
});

app.get("/about", function (req, response) {
  response.render("about", { title: "About" });
});

app.get("/boom", function (req, res) {
  res.status(404).render("404", { title: "Not found" });
});

// Renders a template that does not exist — the map should flag it.
app.get("/ghost", function (req, res) {
  res.render("ghost", { title: "Ghost" });
});

// Renders with a spread — the template may receive anything beyond `title`,
// so the locals are unknown, not just the listed keys.
app.get("/spread", function (req, res) {
  var shared = { current: "spread" };
  res.render("about", { title: "Spread", ...shared });
});

// A catch-all that renders from middleware, not a route — the flow walker
// never sees it, so the map finds it through the loose-render scan.
app.use(function (req, res) {
  res.status(500).render("error", { title: "Error" });
});

module.exports = app;

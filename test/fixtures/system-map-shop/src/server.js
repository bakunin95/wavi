"use strict";
// Demo shop: Express + Prisma (Postgres) + Redis + Stripe.
// Exists so `wavi map` has real code to read; deps are never installed.
var express = require("express");
var app = express();

app.use(express.json());
app.use("/api/orders", require("./routes/orders"));
app.use("/api/products", require("./routes/products"));
app.use("/api/admin", require("./routes/admin"));
app.use("/api/auth", require("./routes/auth"));

app.listen(3000, function () {
  console.log("shop listening on 3000");
});

module.exports = app;

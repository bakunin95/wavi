"use strict";
var prisma = require("../lib/prisma");

function stats(req, res) {
  prisma.order.count().then(function (orders) {
    return prisma.user.count().then(function (users) {
      res.json({ orders: orders, users: users });
    });
  });
}

module.exports = { stats: stats };

"use strict";
var orderService = require("../services/orderService");

function list(req, res) {
  orderService.listOrders().then(function (orders) {
    res.json(orders);
  });
}

function get(req, res) {
  orderService.findWithItems(req.params.id).then(function (order) {
    if (!order) {
      res.status(404).json({ error: "not found" });
      return;
    }
    res.json(order);
  });
}

function create(req, res) {
  orderService.createOrder(req.body).then(function (order) {
    res.status(201).json(order);
  });
}

function refund(req, res) {
  orderService.refund(req.params.id).then(function (order) {
    res.json(order);
  });
}

module.exports = { list: list, get: get, create: create, refund: refund };

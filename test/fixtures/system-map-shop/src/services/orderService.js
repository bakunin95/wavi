"use strict";
var prisma = require("../lib/prisma");
var redis = require("../lib/redis");
var paymentService = require("./paymentService");

function listOrders() {
  return prisma.order.findMany();
}

function findWithItems(id) {
  return redis.get("order:" + id).then(function (cached) {
    if (cached) return JSON.parse(cached);
    return prisma.order.findUnique({ where: { id: id }, include: { items: true } }).then(function (order) {
      if (!order) return null;
      return paymentService.getPayment(order).then(function () {
        return redis.set("order:" + id, JSON.stringify(order), "EX", 300).then(function () {
          return order;
        });
      });
    });
  });
}

function createOrder(body) {
  return prisma.order.create({ data: body });
}

// The only writer that invalidates order:{id}.
function updateStatus(id, status) {
  return prisma.order.update({ where: { id: id }, data: { status: status } }).then(function (order) {
    return redis.del("order:" + id).then(function () {
      return order;
    });
  });
}

// BUG on purpose: refunds the payment and writes orders, but never invalidates
// order:{id} — a refunded order keeps serving its stale cached copy for 300s.
function refund(id) {
  return paymentService.createRefund(id).then(function () {
    return prisma.order.update({ where: { id: id }, data: { status: "REFUNDED" } });
  });
}

module.exports = {
  listOrders: listOrders,
  findWithItems: findWithItems,
  createOrder: createOrder,
  updateStatus: updateStatus,
  refund: refund
};

"use strict";
var prisma = require("../lib/prisma");
var redis = require("../lib/redis");

function listProducts() {
  return redis.get("products:all").then(function (cached) {
    if (cached) return JSON.parse(cached);
    return prisma.product.findMany().then(function (products) {
      return redis.set("products:all", JSON.stringify(products), "EX", 60).then(function () {
        return products;
      });
    });
  });
}

function updateProduct(id, data) {
  return prisma.product.update({ where: { id: id }, data: data }).then(function (product) {
    return redis.del("products:all").then(function () {
      return product;
    });
  });
}

module.exports = { listProducts: listProducts, updateProduct: updateProduct };

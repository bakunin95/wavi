"use strict";
var React = require("react");

var API_URL = process.env.NEXT_PUBLIC_API_URL || "";

function OrdersPage() {
  var orders = [];
  fetch("/api/orders").then(function (r) { return r.json(); }).then(function (data) { orders = data; });
  return <div>Orders: {orders.length} via {API_URL}</div>;
}

module.exports = OrdersPage;

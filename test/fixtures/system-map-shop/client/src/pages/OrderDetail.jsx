"use strict";
var React = require("react");

function OrderDetail(props) {
  var order = null;
  fetch("/api/orders/" + props.id).then(function (r) { return r.json(); }).then(function (data) { order = data; });
  return <div>{order ? "Order " + order.id : "loading"}</div>;
}

module.exports = OrderDetail;

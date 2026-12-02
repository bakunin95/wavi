"use strict";
var stripe = require("stripe")(process.env.STRIPE_SECRET);

function getPayment(order) {
  return stripe.paymentIntents.retrieve(order.paymentIntentId);
}

function createRefund(orderId) {
  return stripe.refunds.create({ payment_intent: "pi_" + orderId });
}

module.exports = { getPayment: getPayment, createRefund: createRefund };

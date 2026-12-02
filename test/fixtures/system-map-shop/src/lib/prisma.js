"use strict";
var PrismaClient = require("@prisma/client").PrismaClient;

var prisma = new PrismaClient();

module.exports = prisma;

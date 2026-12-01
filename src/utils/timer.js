"use strict";
// Leaf module: no outgoing imports; provides timer and progress for the pipeline.
var start = 0;

function startTimer() {
  start = new Date().getTime();
}

function stopTimer() {
  var end = new Date().getTime();
  var time = (end - start) / 1000;
  console.log("Execution time: " + time);
}

function progress(current, total, message) {
  if (typeof process !== "undefined" && process.stdout && process.stdout.write) {
    var msg = message || "Processing";
    process.stdout.write("\r" + msg + " " + current + "/" + total + " ");
  }
}

module.exports = {
  startTimer: startTimer,
  stopTimer: stopTimer,
  progress: progress
};

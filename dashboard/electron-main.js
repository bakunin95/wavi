"use strict";

var path = require("path");
var electron = require("electron");
var app = electron.app;
var BrowserWindow = electron.BrowserWindow;
var ipcMain = electron.ipcMain;
var dialog = electron.dialog;

var serverStarted = false;

function startServer() {
  if (serverStarted) return;
  require("./server.js");
  serverStarted = true;
}

function createWindow() {
  startServer();
  var win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      nodeIntegration: false,
      contextIsolation: true
    }
  });
  win.loadURL("http://127.0.0.1:3456");
  win.on("closed", function () {
    app.quit();
  });
}

ipcMain.handle("select-folder", async function () {
  var result = await dialog.showOpenDialog({
    properties: ["openDirectory"],
    title: "Select folder to analyze"
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }
  return result.filePaths[0];
});

app.whenReady().then(createWindow);

app.on("window-all-closed", function () {
  app.quit();
});

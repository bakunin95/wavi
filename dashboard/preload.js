"use strict";

var contextBridge = require("electron").contextBridge;
var ipcRenderer = require("electron").ipcRenderer;

contextBridge.exposeInMainWorld("electronAPI", {
  selectFolder: function () {
    return ipcRenderer.invoke("select-folder");
  },
  isElectron: true
});

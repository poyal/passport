const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("benchCall", (name, ...args) =>
  ipcRenderer.invoke("bench", name, ...args),
);

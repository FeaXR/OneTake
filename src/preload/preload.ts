import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { StudioApi } from '../shared/api.ts';

function subscribe<T>(channel: string, cb: (value: T) => void): () => void {
  const listener = (_e: IpcRendererEvent, value: T) => cb(value);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: StudioApi = {
  pickWavs: () => ipcRenderer.invoke('dialog:pickWavs'),
  openInNewWindows: (paths) => ipcRenderer.send('app:openInNewWindows', paths),
  droppedFilePath: async (file) => webUtils.getPathForFile(file),
  loadAudio: (path) => ipcRenderer.invoke('audio:load', path),
  onLoadProgress: (cb) => subscribe('audio:loadProgress', cb),
  readAudio: (start, count) => ipcRenderer.invoke('audio:read', start, count),
  allowMicrophone: () => ipcRenderer.invoke('media:allowMicrophone'),
  startRecording: (dir, name, sampleRate, channels) => ipcRenderer.invoke('rec:start', dir, name, sampleRate, channels),
  appendRecording: (planes) => ipcRenderer.invoke('rec:append', planes),
  stopRecording: (trimFrames) => ipcRenderer.invoke('rec:stop', trimFrames),
  takeStartupFile: () => ipcRenderer.invoke('app:takeStartupFile'),
  onOpenFile: (cb) => subscribe('app:openFile', cb),
  takeCommand: () => ipcRenderer.invoke('app:takeCommand'),
  onCommand: (cb) => subscribe('app:command', cb),
  takeRecovered: () => ipcRenderer.invoke('app:takeRecovered'),
  newWindow: () => ipcRenderer.send('app:newWindow'),
  onSettingsChanged: (cb) => subscribe('settings:changed', cb),
  onShortcutsChanged: (cb) => subscribe('shortcuts:changed', cb),
  cliLog: (text, error = false) => ipcRenderer.send('app:cliLog', text, error),
  schedule: {
    get: () => ipcRenderer.invoke('sched:get'),
    save: (schedules) => ipcRenderer.invoke('sched:save', schedules),
    remove: (ids) => ipcRenderer.invoke('sched:remove', ids),
    saveTemplate: (template) => ipcRenderer.invoke('sched:saveTemplate', template),
    removeTemplate: (id) => ipcRenderer.invoke('sched:removeTemplate', id),
    setUpWake: () => ipcRenderer.invoke('sched:setUpWake'),
    report: (run) => ipcRenderer.send('sched:report', run),
    onChanged: (cb) => subscribe('sched:changed', cb),
  },

  saveProject: (wavPath, project) => ipcRenderer.invoke('project:save', wavPath, project),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  saveSettings: (settings) => ipcRenderer.invoke('settings:save', settings),
  getShortcutOverrides: () => ipcRenderer.invoke('shortcuts:get'),
  saveShortcutOverrides: (overrides) => ipcRenderer.invoke('shortcuts:save', overrides),

  pickFolder: (defaultPath) => ipcRenderer.invoke('dialog:pickFolder', defaultPath),
  existingFiles: (dir, names) => ipcRenderer.invoke('fs:existing', dir, names),
  listFiles: (dir) => ipcRenderer.invoke('fs:list', dir),
  listFolders: (dir) => ipcRenderer.invoke('fs:listFolders', dir),
  showInFolder: (path) => ipcRenderer.invoke('shell:showInFolder', path),
  openFolder: (dir) => ipcRenderer.invoke('shell:openFolder', dir),

  startExport: (req) => ipcRenderer.invoke('export:start', req),
  cancelExport: () => ipcRenderer.invoke('export:cancel'),
  onExportProgress: (cb) => subscribe('export:progress', cb),

  appVersion: () => ipcRenderer.invoke('app:version'),
  getUpdateState: () => ipcRenderer.invoke('update:state'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  onUpdateState: (cb) => subscribe('update:state', cb),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  openDownloadPage: () => ipcRenderer.invoke('update:openDownloadPage'),
  openProjectLink: (link) => ipcRenderer.invoke('shell:openProjectLink', link),

  setDirty: (dirty) => ipcRenderer.send('app:setDirty', dirty),
  setTitle: (title) => ipcRenderer.send('app:setTitle', title),
  onSaveAndClose: (cb) => subscribe('app:saveAndClose', cb),
  closeNow: () => ipcRenderer.send('app:closeNow'),
  toggleDevTools: () => ipcRenderer.send('app:toggleDevTools'),
};

contextBridge.exposeInMainWorld('studio', api);

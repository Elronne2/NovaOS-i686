// NovaOS pour Windows 10 — démarre novad et affiche le bureau en plein écran.
const { app, BrowserWindow, shell, ipcMain, globalShortcut, dialog } = require('electron');
const path = require('path');
const { spawn } = require('child_process');

const AS_SHELL = process.argv.includes('--shell');           // lancé à la place d'explorer.exe
process.env.NOVA_SHELL_DIR = path.join(__dirname, 'app', 'shell');
process.env.NOVAD_PORT = process.env.NOVAD_PORT || '7070';
require('./app/novad/server.js');                             // le service tourne dans le processus principal

let win;
function createWindow() {
  win = new BrowserWindow({
    fullscreen: AS_SHELL, kiosk: AS_SHELL, width: 1440, height: 900, frame: !AS_SHELL,
    backgroundColor: '#000000', title: 'NovaOS', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true }
  });
  win.loadURL(`http://127.0.0.1:${process.env.NOVAD_PORT}/`);
  // les liens externes s'ouvrent dans le navigateur par défaut de Windows
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

// Pont « natif » : lancer des programmes Windows depuis NovaOS
ipcMain.handle('nova:open-external', (_e, url) => /^https?:\/\//.test(url) && shell.openExternal(url));
ipcMain.handle('nova:launch', (_e, target) => {
  const allowed = { explorer: 'explorer.exe', taskmgr: 'taskmgr.exe', cmd: 'cmd.exe', powershell: 'powershell.exe', control: 'control.exe', notepad: 'notepad.exe' };
  const exe = allowed[target]; if (!exe) return false;
  spawn(exe, [], { detached: true, stdio: 'ignore' }).unref(); return true;
});
ipcMain.handle('nova:power', async (_e, action) => {
  const args = { shutdown: ['/s', '/t', '0'], restart: ['/r', '/t', '0'], logoff: ['/l'] }[action];
  if (!args) return false;
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Annuler', 'Confirmer'], defaultId: 0, message: `Confirmer : ${action === 'shutdown' ? 'éteindre' : action === 'restart' ? 'redémarrer' : 'fermer la session'} ?` });
  if (r.response === 1) spawn('shutdown.exe', args, { detached: true, stdio: 'ignore' }).unref();
  return true;
});

app.whenReady().then(() => {
  setTimeout(createWindow, 300);
  // issue de secours : Ctrl+Alt+E relance l'Explorateur Windows classique
  globalShortcut.register('Control+Alt+E', () => spawn('explorer.exe', [], { detached: true, stdio: 'ignore' }).unref());
});
app.on('window-all-closed', () => { if (!AS_SHELL) app.quit(); else createWindow(); });

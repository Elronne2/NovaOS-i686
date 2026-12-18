// Copie l'interface (../shell) et le service (../novad/server.js) dans app/ avant l'empaquetage.
const fs = require('fs'), path = require('path');
const out = path.join(__dirname, 'app');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'novad'), { recursive: true });
fs.cpSync(path.join(__dirname, '..', 'shell'), path.join(out, 'shell'), { recursive: true });
fs.copyFileSync(path.join(__dirname, '..', 'novad', 'server.js'), path.join(out, 'novad', 'server.js'));
console.log('Fichiers NovaOS copiés dans app/');

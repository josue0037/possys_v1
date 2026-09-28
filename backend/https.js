'use strict';
// HTTPS local con certificado autofirmado.
//
// Los navegadores de teléfono solo permiten usar la cámara (getUserMedia) en un
// "contexto seguro": https:// o localhost. Si el teléfono abre http://192.168.x.x
// no puede escanear el QR desde la app ni hacer el monitoreo en tiempo real.
// Este módulo genera un certificado para las IPs locales del PC y lo reutiliza
// mientras esas IPs no cambien. La primera vez el navegador muestra un aviso
// ("la conexión no es privada"): se acepta una sola vez por dispositivo.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const CERT_DIR = path.join(__dirname, 'certs');

function certCovers(certPem, hosts) {
  try {
    const cert = new crypto.X509Certificate(certPem);
    if (new Date(cert.validTo) < new Date(Date.now() + 7 * 864e5)) return false;
    const san = cert.subjectAltName || '';
    return hosts.every(h => san.includes(h));
  } catch {
    return false;
  }
}

async function loadOrCreateCert(ips, dir = CERT_DIR) {
  const keyFile = path.join(dir, 'possys-key.pem');
  const certFile = path.join(dir, 'possys-cert.pem');
  const hosts = ['localhost', '127.0.0.1', ...ips];
  if (fs.existsSync(keyFile) && fs.existsSync(certFile)) {
    const cert = fs.readFileSync(certFile, 'utf8');
    if (certCovers(cert, hosts)) return { key: fs.readFileSync(keyFile, 'utf8'), cert };
  }
  let selfsigned;
  try {
    selfsigned = require('selfsigned');
  } catch {
    throw new Error('Falta la dependencia "selfsigned": ejecuta "npm install" dentro de backend/');
  }
  const notAfter = new Date();
  notAfter.setFullYear(notAfter.getFullYear() + 2);
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'POSSYS local' }], {
    keySize: 2048,
    algorithm: 'sha256',
    notAfterDate: notAfter,
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: [{ type: 2, value: 'localhost' }, ...['127.0.0.1', ...ips].map(ip => ({ type: 7, ip }))],
      },
    ],
  });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(keyFile, pems.private, { mode: 0o600 });
  fs.writeFileSync(certFile, pems.cert);
  return { key: pems.private, cert: pems.cert };
}

module.exports = { loadOrCreateCert, certCovers, CERT_DIR };

#!/usr/bin/env node
/* Encrypt or decrypt the vault list.

   encrypt:  node tools/encrypt.js encrypt plain.json 1101 > data/items.json
   decrypt:  node tools/encrypt.js decrypt data/items.json 1101 > plain.json

   plain.json looks like { "items": [ { "id": "...", "section": "done", ... } ] }
   The salt is kept in data/items.json and reused on every re-encryption, so
   old ciphertext and new ciphertext share the same key derivation. */

const fs = require('fs');
const crypto = require('crypto');

const ITERATIONS = 250000;
const DATA = 'data/items.json';

function readSalt() {
  try {
    const current = JSON.parse(fs.readFileSync(DATA, 'utf8'));
    if (current && current.salt) return current.salt;
  } catch (e) {}
  return null;
}

function keyFrom(code, salt, iterations) {
  return crypto.pbkdf2Sync(String(code), Buffer.from(salt, 'base64'), iterations || ITERATIONS, 32, 'sha256');
}

const [mode, file, code] = process.argv.slice(2);
if (!mode || !file || !code) {
  console.error('usage: node tools/encrypt.js encrypt|decrypt <file> <code>');
  process.exit(1);
}

if (mode === 'encrypt') {
  const plain = JSON.parse(fs.readFileSync(file, 'utf8'));
  const salt = readSalt() || crypto.randomBytes(16).toString('base64');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(code, salt), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const out = {
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: ITERATIONS,
    salt: salt,
    iv: iv.toString('base64'),
    ciphertext: Buffer.concat([body, tag]).toString('base64')
  };
  process.stdout.write(JSON.stringify(out, null, 2) + '\n');
} else if (mode === 'decrypt') {
  const env = JSON.parse(fs.readFileSync(file, 'utf8'));
  const raw = Buffer.from(env.ciphertext, 'base64');
  const body = raw.slice(0, raw.length - 16);
  const tag = raw.slice(raw.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFrom(code, env.salt, env.iterations), Buffer.from(env.iv, 'base64'));
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
  process.stdout.write(plain + '\n');
} else {
  console.error('mode must be encrypt or decrypt');
  process.exit(1);
}

import { sign, verify } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const data = readFileSync('SHA256SUMS.txt');
const signature = sign(null, data, process.env.RSNOTE_UPDATE_SIGNING_KEY);
const pub = readFileSync(new URL('../native/update-key.pem', import.meta.url));
if (!verify(null, data, pub, signature)) throw Error('Release key does not match the application');
writeFileSync('SHA256SUMS.txt.sig', signature, { flag: 'wx' });

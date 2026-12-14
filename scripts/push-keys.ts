// Genera el par de claves VAPID para los avisos (una sola vez).
//   npm run push:keys
// La pública va en .env (VITE_VAPID_PUBLIC_KEY) y en los secretos de Supabase.
// La privada SOLO en los secretos de Supabase (VAPID_PRIVATE_KEY). No la subas a git.

import { generateKeyPairSync } from 'node:crypto';

const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pub = publicKey.export({ format: 'jwk' });
const priv = privateKey.export({ format: 'jwk' });

const b64url = (b: Buffer) => b.toString('base64url');
// Clave pública sin comprimir: 0x04 + x + y
const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x!, 'base64url'), Buffer.from(pub.y!, 'base64url')]);

console.log(`VAPID_PUBLIC_KEY=${b64url(raw)}`);
console.log(`VAPID_PRIVATE_KEY=${priv.d}`);

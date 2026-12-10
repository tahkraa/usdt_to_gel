import {createHash} from 'node:crypto';
const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const checksum=(b:Buffer)=>createHash('sha256').update(createHash('sha256').update(b).digest()).digest().subarray(0,4);
export function validTronAddress(s: unknown): s is string {
  if(typeof s!=='string'||s.length!==34||!s.startsWith('T')) return false;
  try {let n=0n;for(const c of s){const i=alphabet.indexOf(c);if(i<0)return false;n=n*58n+BigInt(i);}const b=Buffer.from(n.toString(16).padStart(50,'0'),'hex');return b.length===25&&b[0]===0x41&&checksum(b.subarray(0,21)).equals(b.subarray(21));}catch{return false;}
}

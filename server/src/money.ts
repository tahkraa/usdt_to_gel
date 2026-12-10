/** Amounts cross JSON boundaries as decimal strings. Calculations use integers. */
export function units(value: unknown): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,8})(\.\d{1,6})?$/.test(value)) throw new Error('Введите сумму строкой, не более 6 знаков после точки');
  const [a,b='']=value.split('.'); return BigInt(a)*1000000n+BigInt(b.padEnd(6,'0'));
}
export function decimal(v: bigint, scale=6): string {
  const p=10n**BigInt(scale); return `${v/p}.${(v%p).toString().padStart(scale,'0')}`;
}
export function quote(value: unknown) {
  const a=units(value);
  if(a<50000000n || a>10000000000n) throw new Error('Лимит: от 50 до 10000 USDT включительно');
  // Fee is in 1e-9 USDT: exact 1.5% of micro-USDT.
  const fee=a*15n>5000000000n ? a*15n : 5000000000n;
  // Here fee is in 1e-9 USDT: a * 15 / 1000 micro-USDT.
  const net=a*1000n-fee;
  const denominator=100000000000n;
  const gel=(net*27135n+denominator/2n)/denominator;
  return {amount:decimal(a),amountUnits:a.toString(),fee:decimal(fee,9),rate:'2.7135',gel:decimal(gel,2),gelMinor:Number(gel)};
}

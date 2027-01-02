// Per i test: certificato finto con l'estensione di attestazione di Android (stessa struttura DER dei telefoni) e lettura degli ZIP.
const zlib = require('zlib');
const len = n => (n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255]);
const el = (tag, ...c) => { const b = Buffer.concat(c.map(x => Buffer.from(x))); return Buffer.concat([Buffer.from([].concat(tag)), Buffer.from(len(b.length)), b]); };
const seq = (...c) => el(0x30, ...c), set = (...c) => el(0x31, ...c), oct = b => el(4, b), int = n => el(2, [n]), en = n => el(10, [n]), ctx = (n, ...c) => el([0xbf, 0x80 | (n >> 7), n & 127], ...c);
const OID = Buffer.from([0x06, 0x0a, 0x2b, 0x06, 0x01, 0x04, 0x01, 0xd6, 0x79, 0x02, 0x01, 0x11]), DIGEST = Buffer.alloc(32, 0xab);
/** o: { level, locked, boot, critical, noExt } */
function fakeCert(challenge, o) {
    o = Object.assign({ level: 1, locked: true, boot: 0 }, o);
    const app = seq(set(seq(oct('it.skyguardian.app'), int(1))), set(oct(DIGEST)));
    const desc = seq(int(4), en(o.level), int(41), en(o.level), oct(Buffer.from(challenge, 'hex')), oct(''), seq(ctx(701, int(9)), ctx(709, oct(app))), seq(el(0xa2, int(3)), ctx(704, seq(oct(Buffer.alloc(32, 7)), el(1, [o.locked ? 255 : 0]), en(o.boot), oct(Buffer.alloc(32, 9)))), ctx(705, int(14))));
    return seq(seq(int(1), o.noExt ? seq(int(2)) : seq(OID, ...(o.critical ? [el(1, [255])] : []), oct(desc))));
}
const fakeChain = (challenge, o) => [fakeCert(challenge, o), seq(int(1)), seq(int(2))].map(b => b.toString('base64'));
function unzip(b) {
    const out = new Map(), end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); let p = b.readUInt32LE(end + 16);
    for (let i = b.readUInt16LE(end + 10); i > 0; i--) {
        const n = b.readUInt16LE(p + 28), name = b.toString('utf8', p + 46, p + 46 + n), at = b.readUInt32LE(p + 42), from = at + 30 + b.readUInt16LE(at + 26), raw = b.subarray(from, from + b.readUInt32LE(p + 20)), data = b.readUInt16LE(p + 10) === 8 ? zlib.inflateRawSync(raw) : raw;
        if (data.length !== b.readUInt32LE(p + 24) || (zlib.crc32 && zlib.crc32(data) !== b.readUInt32LE(p + 16))) throw new Error('ZIP rovinato: ' + name);
        out.set(name, data); p += 46 + n + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
    }
    return out;
}
module.exports = { fakeCert, fakeChain, unzip, DIGEST: DIGEST.toString('hex') };

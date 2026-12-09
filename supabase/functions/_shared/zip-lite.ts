// Lector mínimo de ZIP, sin dependencias, para leer la salida de Replicate (un ZIP de máscaras PNG).
// Sólo lee (nunca escribe a disco), no admite cifrado ni ZIP64, y falla cerrado ante cualquier cosa rara:
//   - límites de entradas, de tamaño por entrada y de tamaño total (contra bombas de descompresión);
//   - el tamaño declarado no puede ser menor al real: la descompresión se corta al pasar el límite;
//   - nombres con «..», rutas absolutas o barras invertidas se ignoran.
// Sin tipos especiales ni enums: corre igual en Deno y en Node (pruebas).

export class ZipError extends Error {
  constructor(message: string) { super(message); this.name = 'ZipError'; }
}

export interface ZipEntry { name: string; data: Uint8Array }
export interface ZipLimits { maxEntries: number; maxEntryBytes: number; maxTotalBytes: number; accept?: (name: string) => boolean }

const EOCD = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;

function u16(v: DataView, o: number): number { return v.getUint16(o, true); }
function u32(v: DataView, o: number): number { return v.getUint32(o, true); }

async function inflateRaw(data: Uint8Array, limit: number): Promise<Uint8Array> {
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) { await reader.cancel(); throw new ZipError('Una entrada del ZIP supera el tamaño permitido.'); }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

export async function readZipEntries(bytes: Uint8Array, limits: ZipLimits): Promise<ZipEntry[]> {
  if (bytes.length < 22) throw new ZipError('El ZIP está vacío o dañado.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) { if (u32(view, i) === EOCD) { eocd = i; break; } }
  if (eocd < 0) throw new ZipError('El ZIP no tiene directorio central.');
  const total = u16(view, eocd + 10), cdSize = u32(view, eocd + 12), cdOffset = u32(view, eocd + 16);
  if (total === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) throw new ZipError('ZIP64 no admitido.');
  if (total > limits.maxEntries) throw new ZipError('El ZIP trae demasiadas entradas.');
  if (cdOffset + cdSize > bytes.length) throw new ZipError('El directorio central está fuera del archivo.');

  const out: ZipEntry[] = [];
  let pos = cdOffset, declaredTotal = 0;
  const decoder = new TextDecoder('utf-8', { fatal: false });
  for (let n = 0; n < total; n++) {
    if (pos + 46 > bytes.length || u32(view, pos) !== CENTRAL) throw new ZipError('Directorio central inválido.');
    const flags = u16(view, pos + 8), method = u16(view, pos + 10);
    const compSize = u32(view, pos + 20), size = u32(view, pos + 24);
    const nameLen = u16(view, pos + 28), extraLen = u16(view, pos + 30), commentLen = u16(view, pos + 32), localOffset = u32(view, pos + 42);
    const name = decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    if (name.includes('..') || name.startsWith('/') || name.includes('\\')) continue;
    if (limits.accept && !limits.accept(name)) continue;
    if (flags & 1) throw new ZipError('ZIP cifrado no admitido.');
    if (size > limits.maxEntryBytes) throw new ZipError('Una entrada del ZIP supera el tamaño permitido.');
    declaredTotal += size;
    if (declaredTotal > limits.maxTotalBytes) throw new ZipError('El ZIP supera el tamaño total permitido.');
    if (localOffset + 30 > bytes.length || u32(view, localOffset) !== LOCAL) throw new ZipError('Encabezado local inválido.');
    const start = localOffset + 30 + u16(view, localOffset + 26) + u16(view, localOffset + 28);
    if (start + compSize > bytes.length) throw new ZipError('Una entrada se sale del archivo.');
    const raw = bytes.subarray(start, start + compSize);
    let data: Uint8Array;
    if (method === 0) data = raw.slice();
    else if (method === 8) data = await inflateRaw(raw, Math.min(size, limits.maxEntryBytes));
    else throw new ZipError('Método de compresión no admitido.');
    if (data.length !== size) throw new ZipError('El tamaño de una entrada no coincide con el declarado.');
    out.push({ name, data });
  }
  return out;
}

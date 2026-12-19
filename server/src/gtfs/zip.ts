/** Kleiner Promise-Wrapper um yauzl für wahlfreien Zugriff auf ZIP-Einträge. */
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import yauzl from 'yauzl';

export class ZipReader {
  private constructor(
    private readonly zip: yauzl.ZipFile,
    private readonly entries: Map<string, yauzl.Entry>,
  ) {}

  static open(file: string): Promise<ZipReader> {
    return new Promise((resolve, reject) => {
      yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, zip) => {
        if (err || !zip) return reject(err ?? new Error('ZIP konnte nicht geöffnet werden'));
        const entries = new Map<string, yauzl.Entry>();
        zip.on('entry', (e: yauzl.Entry) => {
          entries.set(e.fileName.replace(/^.*\//, ''), e);
          zip.readEntry();
        });
        zip.on('end', () => resolve(new ZipReader(zip, entries)));
        zip.on('error', reject);
        zip.readEntry();
      });
    });
  }

  has(name: string): boolean {
    return this.entries.has(name);
  }

  stream(name: string): Promise<Readable> {
    const e = this.entries.get(name);
    if (!e) return Promise.reject(new Error(`${name} fehlt im GTFS-Archiv`));
    return new Promise((resolve, reject) => {
      this.zip.openReadStream(e, (err, s) => (err || !s ? reject(err) : resolve(s)));
    });
  }

  async text(name: string): Promise<string> {
    const s = await this.stream(name);
    const chunks: Buffer[] = [];
    for await (const c of s) chunks.push(c as Buffer);
    return Buffer.concat(chunks)
      .toString('utf8')
      .replace(/^\uFEFF/, '');
  }

  /** Zeilenweise lesen, ohne die Datei in den Speicher zu laden */
  async *lines(name: string): AsyncGenerator<string> {
    const s = await this.stream(name);
    const rl = createInterface({ input: s, crlfDelay: Infinity });
    let first = true;
    for await (const line of rl) {
      yield first ? line.replace(/^\uFEFF/, '') : line;
      first = false;
    }
  }

  close(): void {
    this.zip.close();
  }
}

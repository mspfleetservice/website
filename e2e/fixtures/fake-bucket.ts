/**
 * The fake receipts bucket of the browser tests (section 4.4 of the portal
 * specification). The file routes answer 302 to a presigned S3 GET; this
 * stands in for S3's answer to that link. It is a local HTTP server on
 * 127.0.0.1 with a port the system picks, and it answers a GET of a stored
 * key with the object's bytes and the headers that the link's query
 * parameters `response-content-type`, `response-content-disposition` and
 * `response-cache-control` set, as S3 sets them for a signed request
 * (https://docs.aws.amazon.com/AmazonS3/latest/API/API_GetObject.html).
 *
 * It is a real server rather than a page.route answer because, in this
 * repository's runs, WebKit starts no download for an answer that page.route
 * fulfills (Playwright does not document it), so only an answer from the
 * network shows the download in both engines. Any other request, such as
 * a key it does not hold, is recorded as a problem and answered 404; the test
 * fixture fails the test on it.
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { FileDisposition } from '../../api/src/contract.ts';

/** The three response parameters a file link is presigned with (section 4.4). */
export interface FileAnswer {
  readonly 'response-content-type': string;
  readonly 'response-content-disposition': string;
  readonly 'response-cache-control': string;
}

/**
 * The response parameters of each file link, for a receipt dated `date`
 * (YYYY-MM-DD), as the API presigns them (section 4.4): Open (`inline`) is
 * `application/pdf` with `inline; filename="receipt-YYYY-MM-DD.pdf"`, and
 * Download (`attachment`) is `application/octet-stream` with
 * `attachment; filename="receipt-YYYY-MM-DD.pdf"`; both are `no-store`.
 */
export function fileAnswer(disposition: FileDisposition, date: string): FileAnswer {
  return {
    'response-content-type': disposition === 'attachment' ? 'application/octet-stream' : 'application/pdf',
    'response-content-disposition': `${disposition}; filename="receipt-${date}.pdf"`,
    'response-cache-control': 'no-store',
  };
}

/** One request the browser made to the bucket. */
export interface BucketCall {
  readonly method: string;
  readonly url: URL;
}

const headerOf = {
  'response-content-type': 'Content-Type',
  'response-content-disposition': 'Content-Disposition',
  'response-cache-control': 'Cache-Control',
} as const satisfies Record<keyof FileAnswer, string>;

/** The fake bucket: start it, put an object, hand the page its link, close it. */
export class FakeBucket {
  /** Every request the browser made to the bucket. */
  readonly calls: BucketCall[] = [];
  /** Requests the bucket could not answer: another method, or a key it does not hold. */
  readonly problems: string[] = [];
  readonly #objects = new Map<string, Buffer>();
  readonly #server: Server;

  private constructor(server: Server) {
    this.#server = server;
  }

  /** Starts a bucket on 127.0.0.1, on a port the system picks. */
  static async start(): Promise<FakeBucket> {
    const server = createServer();
    const bucket = new FakeBucket(server);
    server.on('request', (request: IncomingMessage, response: ServerResponse) => bucket.#answer(request, response));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    return bucket;
  }

  /** The bucket's origin, http://127.0.0.1:{port}. */
  get origin(): string {
    return `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
  }

  /** Stores an object and returns its link with the response parameters, standing in for the presigned GET. */
  link(key: string, bytes: Buffer, answer: FileAnswer): string {
    this.#objects.set(key, bytes);
    const url = new URL(`/${key}`, this.origin);
    for (const [name, value] of Object.entries(answer)) url.searchParams.set(name, value);
    return url.href;
  }

  /** Stops the server and drops its open connections. */
  async close(): Promise<void> {
    this.#server.closeAllConnections();
    await new Promise<void>((resolve, reject) => this.#server.close((error) => (error ? reject(error) : resolve())));
  }

  #answer(request: IncomingMessage, response: ServerResponse): void {
    const url = new URL(request.url ?? '/', this.origin);
    const method = request.method ?? '';
    this.calls.push({ method, url });
    const bytes = this.#objects.get(decodeURIComponent(url.pathname.slice(1)));
    if (method !== 'GET' || bytes === undefined) {
      this.problems.push(`bucket request it cannot answer: ${method} ${url.pathname}`);
      response.writeHead(404, { 'Content-Type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
      return;
    }
    // Without a parameter, S3 answers with the stored object's own headers; every receipt is stored as application/pdf (D22).
    const headers: Record<string, string> = { 'Content-Type': 'application/pdf', 'Content-Length': String(bytes.length) };
    for (const [name, header] of Object.entries(headerOf)) {
      const value = url.searchParams.get(name);
      if (value !== null) headers[header] = value;
    }
    response.writeHead(200, headers).end(bytes);
  }
}

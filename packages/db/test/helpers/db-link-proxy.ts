import { type Socket, connect, createServer } from 'node:net';

// Reicht den Verkehr zwischen Pool und echtem PostgreSQL durch und kann die Leitung stoeren. So entsteht
// eine halb offene Verbindung wirklich: der Client sendet, der Server antwortet, aber nichts kommt an. Ein
// `pg_sleep` taete das nicht, denn dort antwortet der Server am Ende doch noch. Nur fuer db-Tests dieses
// Pakets, deshalb nicht in `@fluvo/db/testing`.

export interface DbLinkProxy {
  readonly port: number;
  // Offene Verbindungen bleiben bestehen, ihre Daten gehen verloren (Failover, verworfener NAT-Eintrag).
  // Neue Verbindungen arbeiten normal: das Netz ist wieder da, nur die alte Leitung ist tot.
  freezeOpenConnections(): void;
  // Harter Abriss der offenen Verbindungen; der Client erfaehrt es sofort.
  dropOpenConnections(): void;
  close(): Promise<void>;
}

interface Link {
  readonly client: Socket;
  readonly upstream: Socket;
  frozen: boolean;
}

export async function startDbLinkProxy(target: {
  readonly host: string;
  readonly port: number;
}): Promise<DbLinkProxy> {
  const links = new Set<Link>();

  const server = createServer((client) => {
    const upstream = connect(target.port, target.host);
    const link: Link = { client, upstream, frozen: false };
    links.add(link);
    client.on('data', (chunk) => {
      if (!link.frozen) upstream.write(chunk);
    });
    upstream.on('data', (chunk) => {
      if (!link.frozen) client.write(chunk);
    });
    const tearDown = (): void => {
      links.delete(link);
      client.destroy();
      upstream.destroy();
    };
    client.on('close', tearDown);
    upstream.on('close', tearDown);
    // Ein Abbruch ist hier der gewollte Stoerfall; 'close' folgt und raeumt auf.
    client.on('error', tearDown);
    upstream.on('error', tearDown);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('Durchreicher hat keinen Port bekommen');
  }

  return {
    port: address.port,
    freezeOpenConnections() {
      for (const link of links) link.frozen = true;
    },
    dropOpenConnections() {
      for (const link of links) {
        link.client.destroy();
        link.upstream.destroy();
      }
    },
    async close() {
      for (const link of links) {
        link.client.destroy();
        link.upstream.destroy();
      }
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error === undefined) resolve();
          else reject(error);
        });
      });
    },
  };
}

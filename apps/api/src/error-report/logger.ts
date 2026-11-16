// Die Teile des Server-Loggers, die der Meldeweg braucht; der Fastify-Logger erfuellt sie.
export interface ReportLogger {
  error(fields: object, message: string): void;
  warn(fields: object, message: string): void;
}

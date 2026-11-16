import type { ErrorReport } from '@fluvo/schemas';
import type { ReportLogger } from './logger.js';

// Logzeilen des Meldewegs (ADR 0060 Abschnitt 5): jede Meldung des Servers einzeln, Meldungen eines Geraets
// je Zeitfenster gedeckelt, danach eine Zeile mit der Zahl der weiteren. Sonst koennte ein Geraet echte Zeilen
// aus dem nach Groesse rotierenden Protokoll schieben. Die Zeilen tragen alle Felder der Meldung, auch
// Tenant-, Bestell-, Ereignis- und Geraete-ID — sie bleiben im Protokoll auf dem Server (Abschnitt 8).

export interface ReportLogLimits {
  readonly clientLinesPerDevice: number;
  readonly clientLineWindowMs: number;
  readonly maxDevices: number;
}

export const DEFAULT_REPORT_LOG_LIMITS: ReportLogLimits = {
  clientLinesPerDevice: 20,
  clientLineWindowMs: 10 * 60_000,
  maxDevices: 1_000,
};

export interface ReportLog {
  write(report: ErrorReport, bundleId?: string): void;
  // Schreibt faellige Zeilen „n weitere vom Geraet“.
  flush(): void;
}

interface DeviceWindow {
  readonly tenantId: string;
  readonly deviceId: string;
  readonly endsAt: number;
  written: number;
  suppressed: number;
}

export function createReportLog(options: {
  readonly log: ReportLogger;
  readonly now: () => Date;
  readonly limits?: Partial<ReportLogLimits>;
}): ReportLog {
  const { log, now } = options;
  const limits = { ...DEFAULT_REPORT_LOG_LIMITS, ...options.limits };
  // Map in Einfuegereihenfolge: der aelteste Eintrag faellt zuerst heraus, wenn der Speicher voll ist.
  const devices = new Map<string, DeviceWindow>();

  function suppressedLine(window: DeviceWindow): void {
    if (window.suppressed === 0) return;
    log.warn(
      {
        event: 'error_report_device_suppressed',
        tenant_id: window.tenantId,
        device_id: window.deviceId,
        suppressed: window.suppressed,
      },
      'further error reports from a device were not logged',
    );
  }

  function close(key: string, window: DeviceWindow): void {
    devices.delete(key);
    suppressedLine(window);
  }

  // Darf ein Geraet jetzt noch eine Einzelzeile schreiben?
  function admitClientLine(report: ErrorReport, t: number): boolean {
    const tenantId = report.tenant_id ?? '';
    const deviceId = report.device_id ?? '';
    const key = `${tenantId}:${deviceId}`;
    const existing = devices.get(key);
    if (existing !== undefined && t >= existing.endsAt) close(key, existing);
    let window = devices.get(key);
    if (window === undefined) {
      window = {
        tenantId,
        deviceId,
        endsAt: t + limits.clientLineWindowMs,
        written: 0,
        suppressed: 0,
      };
      devices.set(key, window);
      while (devices.size > limits.maxDevices) {
        const [oldestKey, oldest] = devices.entries().next().value ?? [];
        if (oldestKey === undefined || oldest === undefined) break;
        close(oldestKey, oldest);
      }
    }
    if (window.written < limits.clientLinesPerDevice) {
      window.written += 1;
      return true;
    }
    window.suppressed += 1;
    return false;
  }

  return {
    write(report, bundleId) {
      if (report.source === 'client' && !admitClientLine(report, now().getTime())) return;
      log.error(
        {
          event: 'error_report',
          ...report,
          ...(report.reported_order_id === undefined ? {} : { reported_order_id_unverified: true }),
          ...(bundleId === undefined ? {} : { bundle_id: bundleId }),
        },
        'error reported',
      );
    },
    flush() {
      const t = now().getTime();
      for (const [key, window] of [...devices]) {
        if (t >= window.endsAt) close(key, window);
      }
    },
  };
}

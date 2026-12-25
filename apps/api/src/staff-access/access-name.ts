import type { FastifyReply, FastifyRequest } from 'fastify';
import {
  STAFF_ACCESS_NAME_HEADER,
  STAFF_ACCESS_REFUSED_STATUS,
  staffAccessNameOf,
} from '@fluvo/schemas';

// Zu welchem Zugriff ein Fenster der Restaurant-App gehört (ADR 0075, Nachtrag 2026-12-25). Zwei Fenster eines
// Browsers teilen sich das Cookie: Geht der Betreiber im zweiten in ein anderes Restaurant, handelte das erste sonst
// dort. Die App nennt deshalb den Zugriff, den sie anzeigt; hier wird er mit der Sitzung verglichen, bevor etwas
// geschieht. Verglichen wird als ganze Zeichenkette, die Angabe wird nie zerlegt und wählt kein Restaurant: Das kommt
// allein aus der Sitzung.

export function refuseOtherStaffAccess(reply: FastifyReply): FastifyReply {
  return reply.code(STAFF_ACCESS_REFUSED_STATUS.otherAccess).send({ error: 'other_staff_access' });
}

// Im Zugriff ohne Angabe: das Fenster einer Person oder eine App von vor dieser Gegenprobe. Der Server weiß nicht,
// welches Restaurant es zeigt, und gibt deshalb nichts heraus und ändert nichts. Neu laden genügt.
export function refuseUnnamedStaffAccess(reply: FastifyReply): FastifyReply {
  return reply.code(STAFF_ACCESS_REFUSED_STATUS.notNamed).send({ error: 'staff_access_not_named' });
}

// Der Zugriff, den die Anfrage nennt; ohne Angabe `undefined`. Eine doppelte oder leere Angabe ist eine Angabe und
// passt zu keinem Zugriff.
export function namedStaffAccess(request: FastifyRequest): string | undefined {
  const value = request.headers[STAFF_ACCESS_NAME_HEADER];
  return Array.isArray(value) ? value.join() : value;
}

export function nameOfStaffAccess(access: {
  readonly tenantId: string;
  readonly startedAt: Date;
}): string {
  return staffAccessNameOf({
    tenant_id: access.tenantId,
    access_started_at: access.startedAt.toISOString(),
  });
}

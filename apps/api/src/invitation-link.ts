// Der Einladungs-Token steht im Fragment, damit er nie als Query oder Pfad an einen Server geht. `#t=` ist
// bewusst nicht `#token=`: das gehoert dem Geraete-Code-Link, der ein schon eingerichtetes Geraet betrifft.
export function invitationLink(token: string): string {
  return `/einladung#t=${token}`;
}

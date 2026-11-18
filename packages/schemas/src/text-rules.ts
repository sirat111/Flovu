// Steuer- und Formatzeichen (Zeilenumbruch, Nullbreite, Nullbyte) haben in einem Namen, der angezeigt oder gedruckt
// wird, nichts verloren. Ohne `g`-Flag: `test` behaelt keinen Zustand, die Regel laesst sich teilen.
export const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/u;

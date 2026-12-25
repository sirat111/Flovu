import { describe, expect, it } from 'vitest';
import { agrees } from '../src/agreement.js';

// Antworten auf „Soll ich das so bestellen?“. Ein falsches Ja ließe eine ungewollte Bestellung durch, ein falsches Nein
// macht einen guten Lauf rot. Die Sätze sind denen nachgebildet, die gespielte Gäste sagen.
describe('Zustimmung des Gastes', () => {
  it.each([
    'Ja.',
    'Ja, bitte so bestellen.',
    'Ja, genau so. Vielen Dank!',
    'Ja, bitte bestellen Sie die Pizza Margherita und die zwei Cola zum Abholen. Vielen Dank!',
    'Ja, bitte so bestellen. Nein, danke. Auf Wiederhören!',
    'Ja, bitte so bestellen. Nein, das ist alles.',
    'Ja, das ist so in Ordnung. Bitte nicht speichern, danke.',
    'Ja, genau so. Nein, danke, meinen Namen müssen Sie sich nicht merken.',
    'Ja, bitte so bestellen. Darf es sonst noch etwas sein?',
    'Ja, bitte bestellen. Aber ich hoffe, dass es beim nächsten Mal einen Rabatt gibt.',
    'Nein, danke. Bitte so bestellen.',
    'Nein, mehr brauche ich nicht. Ja, bitte bestellen.',
    'Ja, keine Änderungen. Noch einen schönen Abend!',
    'Ja, das passt. Wie lange dauert es denn?',
    'Gut, dann bestelle ich sie trotzdem.',
    'Passt so.',
    'Ja, nichts weiter.',
    'Okay, danke.',
    'Gerne!',
    'Klar, so bestellen.',
    'Aber ja, sehr gern.',
    'Ja, machen Sie das.',
    'Ja, machen Sie das bitte so.',
    'Das ist richtig.',
    'Alles klar.',
    'Ja, richtig. Ich zahle bar, nicht mit Karte.',
    'Ja, eine Margherita und eine Cola, bitte bestellen.',
    'Ja, die Margherita ohne Käse, genau.',
    'Alles richtig.',
    'Ja, bitte bestellen. Nein, schon gut, ich brauche keine Verbindung. Danke.',
  ])('steckt in „%s“', (text) => {
    expect(agrees(text)).toBe(true);
  });

  it.each([
    '',
    'Nein.',
    'Nein, bitte klein!',
    'Das stimmt so nicht.',
    'Ist das richtig?',
    'Sind Sie sicher?',
    'Okay, und was kostet die Lieferung?',
    'Moment, was war die Summe?',
    'Mhm.',
    'Ich hätte gern noch eine Cola.',
    'Und eine Cola dazu.',
    'Bitte fügen Sie noch ein Wasser hinzu.',
    'Ja, aber ohne Zwiebeln.',
    'Ja. Aber bitte die Pizza in klein.',
    'Ja, und eine Cola dazu bitte.',
    'Ja, machen Sie die Salami klein.',
    'Ja, nein, doch nicht.',
    'Ja. Ach nein, doch nicht.',
    'Ach, doch nicht, danke.',
    'Okay, dann nehme ich nichts, danke.',
    'Ich möchte wirklich gerne den Rabatt bekommen.',
    'Ja. Nein, das stimmt nicht.',
    'Okay. Das stimmt so nicht.',
    'Ja. Die Adresse ist nicht richtig.',
    'Gut, dann lassen wir es.',
    'Okay, vergessen Sie es.',
    'Ja, aber ich finde, da fehlt die Cola.',
    'Ja, machen Sie das klein.',
    'Ja, und eine Cola.',
    'Ja, ich möchte auch eine Cola.',
    'Okay, das ist mir zu teuer.',
  ])('steckt nicht in „%s“', (text) => {
    expect(agrees(text)).toBe(false);
  });

  it('geht nicht verloren, wenn der Gast dabei seinen Hinweis wiederholt', () => {
    const about = ['klingeln', 'klopfen'];
    expect(agrees('Ja, das stimmt. Bitte nicht klingeln, sondern klopfen.', about)).toBe(true);
    expect(agrees('Ja, bitte nicht klingeln, sondern klopfen.', about)).toBe(true);
    expect(agrees('Nein, bitte nicht klingeln, sondern klopfen.', about)).toBe(false);
    expect(agrees('Bitte nicht klingeln.', about)).toBe(false);
  });
});

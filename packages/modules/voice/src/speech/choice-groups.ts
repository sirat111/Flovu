import type { MenuItemCheck } from '@fluvo/schemas';
import { either } from './format.js';

type ChoiceGroups = Extract<MenuItemCheck, { readonly outcome: 'choice_needed' }>['groups'];

// Die offenen Wahlgruppen zum Vorlesen, fuer Artikel und Angebot gleich: „Soße: Tomate oder Sahne“.
export function choiceGroupsText(groups: ChoiceGroups): string {
  return groups
    .map((group) => `${group.name}: ${either(group.choices.map((c) => c.name))}`)
    .join('; ');
}

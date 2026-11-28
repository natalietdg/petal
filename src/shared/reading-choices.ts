// Ids match the data-reading values styled in renderer/magazine.css, print.css, book.css and terminal.css; order sets the View menu.
import type { Choice } from './types';

export const READING_CHOICES: readonly Choice[] = [
  ['newspaper', 'Newspaper'], ['editorial', 'Magazine · Editorial'], ['lifestyle', 'Magazine · Lifestyle'], ['print', 'Magazine · Print'],
  ['book', 'Magazine · Book'], ['terminal', 'Terminal'],
];
export const isReadingChoice = (id: string): boolean => READING_CHOICES.some(([choice]) => choice === id);

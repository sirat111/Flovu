import { z } from 'zod';

// Thema eines Geräts: `auto` folgt dem Gerät, `light` und `dark` setzen es fest (tokens.css, `data-theme`).
export const ThemeChoiceSchema = z.enum(['auto', 'light', 'dark']);
export type ThemeChoice = z.infer<typeof ThemeChoiceSchema>;

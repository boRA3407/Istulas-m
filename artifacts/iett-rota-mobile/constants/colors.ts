/**
 * Semantic design tokens for the mobile app.
 *
 * These tokens mirror the naming conventions used in web artifacts (index.css)
 * so that multi-artifact projects share a cohesive visual identity.
 *
 * Replace the placeholder values below with values that match the project's
 * brand. If a sibling web artifact exists, read its index.css and convert the
 * HSL values to hex so both artifacts use the same palette.
 *
 * To add dark mode, add a `dark` key with the same token names.
 * The useColors() hook will automatically pick it up.
 */

const colors = {
  light: {
    text: '#0c2231',
    tint: '#e94220',
    background: '#f7f4ed',
    foreground: '#0c2231',
    card: '#fcfbf7',
    cardForeground: '#0c2231',
    primary: '#0b435b',
    primaryForeground: '#fbf8ef',
    secondary: '#f0e8d6',
    secondaryForeground: '#0c2231',
    muted: '#ede9de',
    mutedForeground: '#546978',
    accent: '#e94220',
    accentForeground: '#fbf8ef',
    destructive: '#c7232e',
    destructiveForeground: '#fbf8ef',
    border: '#dfd9cd',
    input: '#d4cbbb',
  },
  dark: {
    text: '#f3eee2',
    tint: '#f6b828',
    background: '#0a161f',
    foreground: '#f3eee2',
    card: '#0f1e29',
    cardForeground: '#f3eee2',
    primary: '#f6b828',
    primaryForeground: '#071823',
    secondary: '#20303c',
    secondaryForeground: '#f3eee2',
    muted: '#1d2b35',
    mutedForeground: '#98a8b3',
    accent: '#e94220',
    accentForeground: '#fbf8ef',
    destructive: '#c7232e',
    destructiveForeground: '#fbf8ef',
    border: '#243642',
    input: '#30434f',
  },
  radius: 12,
};

export default colors;

# Themes

Red Well reads its colors from `~/.config/redwell/theme.json` (or `$REDWELL_THEME`) and reloads
them while running when the file changes. Red Well does not know or care who writes the file, so a
desktop theme manager can own it as one of its outputs, by writing it or by symlinking it.

```json
{
  "light": {
    "background": "#e1e2e7",
    "surface": "#d0d5e3",
    "surface_raised": "#c4c8da",
    "border": "#b4b5b9",
    "foreground": "#3760bf",
    "foreground_muted": "#6172b0",
    "primary": "#2e7de9",
    "primary_foreground": "#e1e2e7",
    "highlight": "#c4b08f",
    "highlight_foreground": "#14223f",
    "shelf": "#7c9cc4",
    "shelf_foreground": "#142a55",
    "wall": "#4d617a",
    "wall_foreground": "#e1e2e7",
    "lamp": "#c9aaf8"
  },
  "dark": {
    "background": "#1a1b26",
    "foreground": "#c0caf5",
    "primary": "#7aa2f7"
  }
}
```

- The Theme setting picks the side: Light, Dark, or System, which follows the desktop's light or dark
  mode as it changes. A side the file leaves out uses the built-in colors.
- Red Well never guesses a color from the others; it only mixes shades of the ones it has. Only
  `background` and `foreground` are required on each side, and must be light or dark to match it. A
  color left out is the built-in one, except `highlight`, which is `primary`, and
  `highlight_foreground`, which is black or white.
- A file with one set of colors and no `light` or `dark` counts for the side its colors suit.
  Unknown keys are ignored.

| Color | Where |
| --- | --- |
| `background`, `foreground` | The page and its text |
| `foreground_muted` | Less important text: page numbers, times, hints |
| `highlight`, `highlight_foreground` | The band behind the word being read aloud, fainter behind its sentence; that word |
| `primary`, `primary_foreground` | Links, headings in the terminal, buttons and the chosen line; the text on them |
| `surface` | The ground behind an opening book |
| `surface_raised`, `border` | Panels and their edge |
| `shelf`, `shelf_foreground` | The boards of the bookcase and the titles on them |
| `wall`, `wall_foreground` | The back of the bookcase and the names on it |
| `lamp` | The light of the lamps in the bookcase |

The wood grain is drawn over `shelf` and `wall`. Muted colors look most like wood, `wall` is best the
darker of the two, and the lamps show best in a color that differs from both.

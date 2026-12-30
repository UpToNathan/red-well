# Themes

Red Well reads its colors from `~/.config/redwell/theme.json` (or `$REDWELL_THEME`) and reloads
them while running when the file changes. Red Well does not know or care who writes the file, so a
desktop theme manager can own it as one of its outputs, by writing it or by symlinking it.

```json
{
  "background": "#e1e2e7",
  "surface": "#d0d5e3",
  "surface_raised": "#c4c8da",
  "border": "#b4b5b9",
  "foreground": "#3760bf",
  "foreground_muted": "#6172b0",
  "primary": "#2e7de9",
  "primary_foreground": "#e1e2e7",
  "highlight": "#8c6c3e",
  "shelf": "#b4865a"
}
```

- `background` and `foreground` are required. Missing keys fall back to a built-in theme.
- `highlight` is the band behind the words being read aloud; it defaults to `primary`.
- `shelf` is the color of the bookcase. The wood grain is drawn over it, so any color works; without
  it the shelf is painted to match the theme.
- Keys may sit at the top level or inside another object (such as `"colors"`); unknown keys are
  ignored. Light or dark is worked out from the two required colors.
- Without the file, "System" looks like the built-in Paper theme. Paper, Sepia and Night are always
  available in the app.

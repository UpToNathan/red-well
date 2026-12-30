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
    "highlight": "#8c6c3e",
    "shelf": "#b4865a"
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
- `background` and `foreground` are required on each side, and must be light or dark to match it.
  Other missing keys fall back to the built-in colors.
- `highlight` is the band behind the words being read aloud; it defaults to `primary`.
- `shelf` is the color of the bookcase. The wood grain is drawn over it, so any color works; without
  it the usual wood gets a light stain of `primary`.
- `lamp` is the light of the bookcase's lamps; without it they burn as usual, with some `primary` in it.
- A file with one set of colors and no `light` or `dark` counts for the side its colors suit.
  Unknown keys are ignored.

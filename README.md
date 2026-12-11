# vox2ogar — palette converter + previewer for OgarVerse

A single-file, zero-dependency Node script that fixes the most common
problem when bringing MagicaVoxel `.vox` files into OgarVerse:
**the palette decides the material.**

In OgarVerse a voxel's material is chosen by its palette **slot number**,
not by MagicaVoxel's material settings:

| Slots    | Material  | In the world                          |
| -------- | --------- | ------------------------------------- |
| 0        | empty     | no voxel                              |
| 1–8      | Light     | glows, lights ~5 m around it          |
| 9–16     | Glass     | tinted, see-through                   |
| 17–24    | Metal     | reflects the sky                      |
| 25–32    | reserved  | matte for now — the tool never uses   |
| 33–255   | Matte     | ordinary surface                      |

A model made without that convention imports with the wrong materials —
or worse, its colours land on light/glass slots and glow when they
shouldn't. `vox2ogar` rewrites the palette and every voxel's colour index
so each colour lands on the right material slot. **The colour itself is
preserved** — only the slot positions change.

## How to use it

You need **Node.js 18+**. No npm install, no build, no dependencies —
it's one file.

```bash
# clone this repo, or just download vox2ogar.mjs
git clone https://github.com/Ghost-Agency/ogarverse-vox-palette
cd ogarverse-vox-palette

node vox2ogar.mjs inspect  mymodel.vox
node vox2ogar.mjs convert  mymodel.vox -o mymodel.ogar.vox
node vox2ogar.mjs preview  mymodel.ogar.vox -o after.png
```

Or install it as a command:

```bash
npm install -g .
vox2ogar inspect mymodel.vox        # same thing, no `node` prefix
```

## Commands

### inspect — see what your palette will become

```bash
node vox2ogar.mjs inspect sculpture.vox
```

Lists every used palette slot, its colour, and the material class it will
get — before you convert anything.

`--palette-png` also writes a slot-map image: a 16×16 grid where each
square is a palette slot, **bright = used by the model, dim = unused,
hatched = reserved (25–32)**. Slot numbers and L/G/M material marks are
drawn on the used cells — the fastest way to see where your colours land.

```bash
node vox2ogar.mjs inspect in.vox --palette-png slots.png
```

### convert — rewrite the file

```bash
node vox2ogar.mjs convert sculpture.vox -o sculpture.ogar.vox --og
```

Writes a new `.vox` with:

- light colours on slots 1–8, glass on 9–16, metal on 17–24, matte on 33+
- every voxel's colour index remapped to its new slot
- the **IMAP** (palette rearrangement) folded in, so what MagicaVoxel
  showed you is what gets converted
- **everything else untouched** — models, transforms, layers and
  animations pass through byte-identical (multi-model scenes keep their
  layout)

Every convert also writes `<out>.palette.png` — the annotated slot map of
the **resulting** palette (bright = used by voxels, dimmed = populated,
hatched = reserved), so you can verify the layout without re-inspecting.

The printed report tells you how many colours became light/glass/metal/
matte, which slots are used, and how many voxels changed colour (e.g.
excess metal shades consolidated into the 8 metal slots).

### preview — see it without opening MagicaVoxel

```bash
node vox2ogar.mjs preview sculpture.vox -o before.png
node vox2ogar.mjs preview sculpture.ogar.vox -o after.png
```

Renders a simple isometric PNG (flat-shaded, three faces). Useful for a
quick before/after check — it's not a substitute for the importer's
real-materials view, but it shows geometry and colour at a glance.

On macOS, `--icon` also stamps the render as the file's Finder icon —
the closest thing to QuickLook for `.vox` without installing anything:

```bash
node vox2ogar.mjs preview sculpture.ogar.vox --icon
```

### palette — export the palette for MagicaVoxel

```bash
node vox2ogar.mjs palette sculpture.ogar.vox -o sculpture.mvpal.png
```

Writes a **256×1 PNG** where pixel *i* is colour index *i+1* (the same
order MagicaVoxel stores in the RGBA chunk). Import it in MagicaVoxel's
palette panel to load the converted palette onto a template — the
workflow for pasting a converted model into a structure template that
already has the OgarVerse palette, without losing slot positions.

Note that a palette image carries **colours only** — material settings
(`_emit`, `_glass`, `_metal`, `_rough`, …) live in MATL chunks inside a
.vox, and there is no standalone material file format. To move materials
between documents you move a .vox that carries them:

### template — a palette + materials carrier .vox

```bash
node vox2ogar.mjs template -o ogarverse-template.vox
```

Writes a tiny `.vox` containing the **full OgarVerse default palette**
plus the stock MATL material definitions on slots 1–24 (and a single
marker voxel to delete). Open it in MagicaVoxel and both the palette and
the material settings load — the template to author or paste converted
models into so emit/glass/metal preview correctly in MV too.

## The three modes: OG, Fidelity, Fidelity+

**`--og`** (default) — strict classification. Near-grey colours bright
enough to read as chrome are guessed as **metal** even without a plan.
Best when the model was authored loosely and you want the tool to find
the shiny bits itself. No flag needed, but `--og` makes intent explicit.

**`--fidelity`** — conservative. Only *declared* materials get reserved
slots: colours listed in the plan, or MagicaVoxel MATL types with
`--auto-materials`. Everything else compresses to matte slots **in the
model's original palette order** — unused entries dropped, the artist's
arrangement kept. Best for carefully authored models where colour
fidelity matters more than material inference.

**`--fidelity+`** — fidelity compression, plus the material rows you
didn't use get filled with the **OgarVerse default palette**: stock
light/glass/metal colours on slots 1–24 and the reserved grey ramp on
25–32, **with matching MATL material settings** so MagicaVoxel previews
them as real emit/glass/metal too (material metadata can't live in a
palette image — it lives in the .vox). The model's own colours still
land entirely on matte — but the converted file carries working emitter,
glass and metal colours ready to paint with. Aliases:
`--fidelity-plus`, `--og-materials`.

```bash
node vox2ogar.mjs convert in.vox -o out.vox --fidelity+
```

## Choosing materials — the plan file

- **light** / **glass**: only colours you list in a plan (safe default —
  nothing glows or turns transparent by surprise)
- **metal**: plan colours, MATL `_metal` (with `--auto-materials`), or —
  in OG mode only — near-greys above `metalMin` within `greyTolerance`
- everything else: **matte**

```bash
node vox2ogar.mjs convert in.vox -o out.vox --plan plan.json
```

```json
{
  "metalMin": 96,
  "greyTolerance": 4,
  "metalColors": ["#707070", "#a9a9a9", "#e2e2e2"],
  "lightColors": ["#00ffff", "#ffcc33"],
  "glassColors": ["#88ccff"]
}
```

- `metalColors` / `lightColors` / `glassColors`: exact hex colours to
  place on those material slots, in order (max 8 each)
- `metalMin`: a grey is metal only if its darkest channel ≥ this
- `greyTolerance`: a colour counts as "grey" if max−min channel ≤ this

## All flags

| Flag | Effect |
| --- | --- |
| `--og` | strict mode (default): near-grey bright colours guessed as metal |
| `--fidelity` | conservative mode: only declared materials get reserved slots; mattes compress in original palette order |
| `--fidelity+` | fidelity mode + unused slots 1–32 filled with the OgarVerse default palette (stock light/glass/metal/reserved colours) |
| `--matte-only` | every colour becomes matte (slots 33+) — use for assets that must not glow or reflect |
| `--auto-materials` | also honour MagicaVoxel MATL types: `_emit` → light, `_glass` → glass, `_metal` → metal |
| `--merge-matte N` | if more than 223 matte colours are used, merge the least-used colours into their nearest survivors until the list fits |
| `--palette-png` | (inspect) write a palette slot-map PNG — bright used cells, dim unused, hatched reserved zone |
| `--icon` | (preview) stamp the render as the .vox file's Finder icon, macOS only |

## Typical workflow

```bash
node vox2ogar.mjs inspect  in.vox --palette-png slots.png  # what will happen?
node vox2ogar.mjs convert  in.vox -o out.vox --fidelity+   # do it (+ out.palette.png)
node vox2ogar.mjs preview  out.vox -o after.png            # sanity check
node vox2ogar.mjs palette  out.vox -o out.mvpal.png        # palette for MV import
```

Then drop `out.vox` on the OgarVerse importer (step 2 for a structure,
or in `objects/` with the manifest for a placed object) and check it by
day and by night — lights and metal are where the difference shows.

## Known limits

- Colour list limits are hard: >8 light, >8 glass, or >223 matte colours
  need a plan adjustment or `--merge-matte`. Excess metal shades are
  consolidated automatically.
- `preview` ignores scene-graph transforms — multi-model files render
  stacked at their origins. It's for checking a model, not a layout.
- Slots 25–32 are reserved by OgarVerse and left empty on purpose.

## License

MIT — see [LICENSE](LICENSE).

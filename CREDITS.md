# Credits

## Visitor model

`public/models/visitor.glb` — the mannequin and animations from the **Universal
Animation Library (Standard)** by **Quaternius** (Tomás Laulhé), released under
**CC0 1.0 Universal**. Obtained from the unmodified CC0 mirror at
https://github.com/J-Ponzo/gltf-universal-animation-library (commit `e24c23c`);
its licence text ships beside the model as `public/models/visitor-CC0.txt`.

Changed here: packed into one GLB, cut down to the thirteen clips the museum
uses (idle, walk, jog, sprint, jump, sit, interact), scale tracks removed. The
mesh, rig and motion are otherwise unmodified. Its two materials are replaced at
runtime with the museum's porcelain and graphite.

- Original: https://quaternius.com/packs/universalanimationlibrary.html

## Surface materials

All **CC0 1.0**. Resized to 1024 px (fabric 512 px) and re-encoded as WebP;
ambient occlusion, roughness and metalness packed into one image where the source
supplies them. The two concrete colour maps also have their contrast reduced.

| Folder in `public/textures/` | Source | Authors |
|---|---|---|
| `oak/` | Poly Haven, *Laminate Floor 02* — https://polyhaven.com/a/laminate_floor_02 | Charlotte Baglioni, Dario Barresi |
| `concrete-floor/` | Poly Haven, *Concrete Floor Worn 001* — https://polyhaven.com/a/concrete_floor_worn_001 | Dimitrios Savva, Rico Cilliers |
| `concrete-cast/` | Poly Haven, *Concrete Wall 008* — https://polyhaven.com/a/concrete_wall_008 | Charlotte Baglioni, Dario Barresi |
| `plaster/` (normal and roughness only) | Poly Haven, *White Stucco* — https://polyhaven.com/a/white_stucco | Amal Kumar |
| `walnut/` | ambientCG, *Wood027* — https://ambientcg.com/a/Wood027 | ambientCG (Lennart Demes) |
| `brushed-steel/` (normal and roughness only) | ambientCG, *Metal011* — https://ambientcg.com/a/Metal011 | ambientCG (Lennart Demes) |
| `fabric/` | ambientCG, *Fabric030* — https://ambientcg.com/a/Fabric030 | ambientCG (Lennart Demes) |

## Environment lighting

`public/env/studio_1k.hdr` — *White Studio 06* by **Grzegorz Wronkowski**, from
Poly Haven (https://polyhaven.com/a/white_studio_06), **CC0 1.0**. Unmodified.

## Props

All **CC0 1.0**. Each was packed into a single GLB with textures at 1024 px or
below, re-encoded as WebP.

| File in `public/models/props/` | Source | Author |
|---|---|---|
| `side-table.glb` | Poly Haven, *Side Table 01* — https://polyhaven.com/a/side_table_01 | James Ray Cock |
| `marble-bust.glb` | Poly Haven, *Marble Bust 01* — https://polyhaven.com/a/marble_bust_01 | Rico Cilliers |
| `picture-frame.glb` (glass removed, artwork blanked) | Poly Haven, *Hanging Picture Frame 01* — https://polyhaven.com/a/hanging_picture_frame_01 | James Ray Cock |
| `succulent.glb` | Poly Haven, *Potted Plant 04* — https://polyhaven.com/a/potted_plant_04 | James Ray Cock |
| `bench.glb` | Innerscene 3D Parts Library, *Span upholstered bench* — https://www.innerscene.com/library | Innerscene |
| `snake-plant.glb` | Innerscene 3D Parts Library, *Snake plant in a pot* | Innerscene |
| `track-light.glb` | Innerscene 3D Parts Library, *Three-head track light* | Innerscene |
| `linear-pendant.glb` | Innerscene 3D Parts Library, *Linear pendant light* | Innerscene |
| `picture-light.glb` | Innerscene 3D Parts Library, *Gallery picture light* | Innerscene |

## Typefaces

`public/fonts/Inter-Regular.ttf` — **Inter** by Rasmus Andersson and the Inter
Project Authors. **SIL Open Font License 1.1** (`public/fonts/Inter-OFL.txt`).

`public/fonts/JetBrainsMono-Regular.ttf` — **JetBrains Mono** by JetBrains.
**SIL Open Font License 1.1** (`public/fonts/JetBrainsMono-OFL.txt`).

Both are modified: one weight, only the characters the museum uses, and each letter's
overlapping shapes merged into one outline (`scripts/fonts.py`).

## Music

`public/audio/`: "Morning Hall", "Long Gallery", "After Closing" and "First Drafts" are
original. `scripts/compose-music.mjs` composes and synthesises them from a chord
progression and a seed each; no recording or sample by anyone else is used.

## Libraries

three.js (MIT), Rapier (Apache-2.0), troika-three-text (MIT).

## Everything else

All architecture, exhibit apparatus, materials, lighting, layout, and algorithm
implementations in this repository are original work by Mahit Pulavarthi.

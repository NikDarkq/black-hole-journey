# Journey to the Centre of a Black Hole

**English** · [Русский](README.ru.md)

Fall into Sagittarius A*, the black hole at the centre of the Milky Way, and see what general relativity says you would see. The picture is not an animation: for every pixel it renders, the shader traces a ray of light back through curved spacetime.

![The start of the descent: the disc behind the hole is bent over the top of the shadow](docs/start.png)

**In development.** The descent works from start to singularity. The flight from Earth and the real sky are not there yet.

## Run

Download the repository and open `index.html`. There is nothing to install, but the page loads [three.js](https://threejs.org) from the internet, and the browser needs WebGL2.

- The page opens in Russian: press **EN** in the top right corner.
- **Begin descent** starts the fall. **Space** or **Pause** stops the time.
- Drag to look around. **Auto view** gives the camera back to the ship.

The quality adjusts itself (**Auto**). If it still stutters, drag the quality slider all the way to the left. On a GeForce GTX 1080 at 1920×1080 the heaviest view takes about 6 ms per frame on Balanced, the default, and about 16 ms on Maximum.

| Crossing the horizon | Half-way from the horizon to the centre |
|---|---|
| ![Nothing special happens at the horizon](docs/horizon.png) | ![The view below the horizon](docs/inside.png) |

The screenshots show the Russian interface at Maximum quality.

## What is real here

**Real:** the paths of light, the shadow, the ring of light around it, the rotation of the disc and the shifts in its colour and brightness, the readings of the clocks and the tides. They follow from the Schwarzschild solution.

**Not real, or simplified:**
- The black hole does not rotate. The real one, judging by observations, does.
- The disc is an assumption. The real Sagittarius A* has no thin bright disc, only hot, thin gas around it. The temperature, texture and flares of the disc are chosen.
- Playback is sped up: 500 times at the start, slowing to real time at the horizon.
- The overall brightness and the glow are tuned for a screen.
- The stars are placed at random. Their colours and relative brightness follow a real catalogue, but the whole sky is about 200 million times brighter than the real one. Otherwise you would not see it next to the disc.
- Everything below the horizon is an extrapolation of the theory. No observation has ever come from there.
- The thinnest rings of light break into dashes, because they are thinner than a pixel. The real ones are unbroken.

## Tests

Open `index.html?test=1` to run 204 numerical checks in the browser. A real graphics card may now and then draw the same frame slightly differently: we have seen it on a GTX 1080. So on a real card the checks that compare two frames are repeated up to four times, and each one prints how many repeats it needed. If one still fails, reload the page.

From the command line, on Windows with Chrome and Node.js:

```
node tools/run-tests.mjs
node tools/disk-reference.mjs
```

The second one computes the reference values by a different method and prints them. It also checks the data tables copied into the app.

Comments in the code are in Russian. Some of them mention working logs and folders that are not published.

## Licence

The code is under the [MIT licence](LICENSE). The data in `tools/data` is not ours:
- `CIE_xyz_1931_2deg.csv`: CIE 2019, *Colour-matching functions of CIE 1931 standard colorimetric observer*, International Commission on Illumination, Vienna, [DOI 10.25039/CIE.DS.xvudnb9b](https://doi.org/10.25039/CIE.DS.xvudnb9b), [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/), unchanged.
- `BSC5_*`: Hoffleit D., Warren W. H., *The Bright Star Catalogue, 5th Revised Ed.*, 1991, [VizieR V/50](https://cdsarc.cds.unistra.fr/viz-bin/cat/V/50), unchanged.

Parts of these tables are copied into `index.html` (`CIE_1931_YBAR`, `STAR_CATALOG_VMAG`, `STAR_CLASS_CATALOG_COUNTS`). They stay under their own terms, not MIT.

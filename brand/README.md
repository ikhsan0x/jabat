# The logo

![Jabat](logo-light.svg)

Two hooks with the shape of a J hold on to each other. One is the app, the other the wallet.

| File                                     | For                                                                                    |
| ---------------------------------------- | -------------------------------------------------------------------------------------- |
| [logo-light.svg](logo-light.svg)         | Light backgrounds                                                                      |
| [logo-dark.svg](logo-dark.svg)           | Dark backgrounds                                                                       |
| [mark.svg](mark.svg)                     | Small spaces, on any background                                                        |
| [mark-one-color.svg](mark-one-color.svg) | Where only one color is possible. It takes the color of the text                       |
| [icon.svg](icon.svg)                     | Apps and profiles, also as PNG with [512](icon-512.png) and [120](icon-120.png) pixels |
| [social.png](social.png)                 | The preview of links                                                                   |

## How it is made

- All points are on a grid of 11 by 11 units.
- All curves are circles with a radius of 1, 2 or 4 units, around the points (4, 4) and (7, 7).
- The strokes are 2 units wide, and the gap between the hooks is 1 unit.
- The second hook is the first one, turned by 180 degrees.
- The colors are indigo `#4a5fd9` and soga brown `#cb7422`, the dyes of Javanese batik.

The letters follow the same rules. The numbers are in [`website/brand.ts`](../website/brand.ts), and its tests fail
if one of them changes. After changing it, write the SVG files again:

```bash
pnpm --filter @jabat/website brand
```

## Using it

You may use the logo to say that your app or wallet works with Jabat. Leave at least 2 units of space around it,
and please do not change its shape or colors, or make it look like Jabat endorses you.

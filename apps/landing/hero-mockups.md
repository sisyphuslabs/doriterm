# Hero video mockups (draft for Q's pick)

Three variants of the terminal.dori.bot / doriterm.com hero carrying the Dec 8 launch film
(x.com/justsisyphus/status/2130345815084568718, 1:08). Built pages: `/hero-a/`, `/hero-b/`, `/hero-c/`.
After Q picks one, the chosen hero moves into `index.html` and the other two pages, their vite inputs and this file are deleted.

|     | Placement                                                                                | Playback                                                         |
| --- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| A   | Full-bleed film is the hero; copy on a scrim at its lower left (copy under it on phones) | Muted loop while on screen, pause button                         |
| B   | Split: copy left, film right in the page's window frame (stacked on phones)              | Muted loop while on screen, pause button                         |
| C   | Current hero unchanged; a "See it in 68 seconds" section under it                        | Poster + one play button; plays with sound and controls on click |

All three: fixed 16:9 box (no layout shift), `poster`, `preload="metadata"` (C: nothing until the click), `muted loop playsinline`.
Playback starts from `hero-video.js` instead of the `autoplay` attribute, so reduced motion never starts it and the poster stays; the pause button resumes it on request.
The film is music with on-screen titles and no narration, so it ships no caption track (unverified by transcript).

## Dribbble references looked at (search: landing page video hero, product video landing page, developer tool landing page)

| Shot                                                         | What makes it work                                                                              | Informs                                                                   |
| ------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Imran Hossen, "Direct cinematic video with a single prompt"  | Product UI shown on a real laptop in a dark room; headline inside the product, not on top of it | A's restraint: the film carries the product, copy stays out of its middle |
| Korsa, telehealth landing (two shots)                        | Full-bleed footage, short copy bottom-left on a dark fade                                       | A's layout and scrim                                                      |
| Kris Anfalova, "Zero-day threat analysis"                    | Full-bleed dark scene, display type set into the lower third                                    | A's lower-third copy                                                      |
| Kris Anfalova, surfsky                                       | Dark product scene filling the frame, copy anchored bottom-left                                 | A                                                                         |
| Maks Kostyniuk, "Built at the core" / "Power without weight" | Split: large type left, media right, one CTA                                                    | B                                                                         |
| Wavespace, "End-to-end tests that write themselves"          | Split with copy left and the product visual right, quiet chrome                                 | B                                                                         |
| Nixtio, AI meeting assistant                                 | Split with the media in a device-free frame                                                     | B's framed film                                                           |
| Rahul Jha, AurumCode                                         | Centered headline, the real code surface framed directly under it                               | C keeps the current centered hero                                         |
| Reza Moradi, Recap                                           | Centered copy, product shot below the fold line                                                 | C                                                                         |
| Shakuro, AI videography coach                                | Dark centered headline over the product in hand; one primary CTA                                | C's single play action                                                    |
| Zajno, laptop render                                         | Product on a device, no copy competing                                                          | Rejected: tilted devices are prop decoration                              |
| Panze, short-video generator                                 | Split dark landing with the product's own UI as the visual                                      | B                                                                         |

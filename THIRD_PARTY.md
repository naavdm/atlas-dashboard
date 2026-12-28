# Third-party notices

Atlas Dashboard includes code derived from Paperclip. Its original MIT notice appears in [LICENSE](LICENSE).

Aurora uses local WOFF2 copies of Inter Regular, Medium and SemiBold from the Inter Project Authors. The SIL Open Font License 1.1 and copyright notices are included in `public/fonts/inter/OFL.txt` and packaged in `dist/web/fonts/inter/OFL.txt`.

The bundled Rajdhani SemiBold font is by Indian Type Foundry. Its SIL Open Font License 1.1 and copyright notice travel with the font. See `public/fonts/rajdhani/OFL.txt` in the source or `dist/web/fonts/rajdhani/OFL.txt` in the Linux archive.

Desktop installers include Electron 45.8.2. Electron and Chromium notices ship beside the executable in `LICENSE` and `LICENSES.chromium.html`. The app code, artwork and font notices are under `resources/app`. The Windows installer uses NSIS.

The application bundle contains the following libraries. The build collects their license texts directly from the installed packages in `dist/NOTICES.txt`.

| Library | Version | License |
| --- | --- | --- |
| @js-temporal/polyfill | 0.5.1 | ISC |
| [ical.js source](https://registry.npmjs.org/ical.js/-/ical.js-2.2.1.tgz) | 2.2.1 | MPL-2.0 |
| ipaddr.js | 2.5.0 | MIT |
| jsbi | 4.3.2 | Apache-2.0 |
| windows-iana | 5.1.0 | MIT |
| @tanstack/query-core and @tanstack/react-query | 5.108.7 | MIT |
| lucide-react | 0.574.0 | ISC and MIT for Feather portions |
| react and react-dom | 19.3.1 | MIT |
| scheduler | 0.28.0 | MIT |
| zod | 4.6.7 | MIT |

The source archive includes a lockfile. Build tools and installed dependency directories are excluded. When updating dependencies, check the generated notices against this list.
